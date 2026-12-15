import * as assert from 'assert';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import * as path from 'path';
import * as tls from 'tls';
import * as vscode from 'vscode';
import { selfSignedCertificate } from '../../localServers';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BR = String.fromCharCode(10);
const LOOPBACK = '127.0.0.1';

const setting = (key: string, value: unknown) =>
  vscode.workspace.getConfiguration('rest-client').update(key, value, vscode.ConfigurationTarget.Global);

function folder(): string {
  const c = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert.ok(c, 'the test needs an open workspace');
  return c!;
}

function write(name: string, content: string): string {
  const filePath = path.join(folder(), name);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

/** A certificate and its key in files of the workspace, the certificate itself, and the fingerprint a client sees when it is served. */
function certificateInFiles(name: string): { cert: string; key: string; pem: string; fingerprint: string } {
  const made = selfSignedCertificate();
  return {
    cert: write(`oidc/${name}.pem`, made.cert),
    key: write(`oidc/${name}.key`, made.key),
    pem: made.cert,
    fingerprint: new crypto.X509Certificate(made.cert).fingerprint256,
  };
}

/** A port nobody listens on, for the callback server of the extension. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/** What one GET to the callback server gave: the certificate it presented, or why there was no answer. */
interface Visit {
  fingerprint?: string;
  error?: NodeJS.ErrnoException;
}

/** What the browser of the test saw at the callback: over TLS, and over plain HTTP when there was no TLS. */
interface Seen {
  overTls: Visit;
  overHttp?: Visit;
}

/**
 * One GET. Over TLS the certificate of the server is verified as a browser
 * would, against `trusted`: the certificates the test itself wrote into the
 * settings, which are made for `localhost`. Which of them was served is for the
 * fingerprint to say.
 */
function get(scheme: 'https' | 'http', host: string, port: number, pathAndQuery: string, trusted: string[] = []): Promise<Visit> {
  return new Promise((resolve) => {
    const options = { host, port, path: pathAndQuery, agent: false, ...(trusted.length > 0 ? { ca: trusted, servername: 'localhost' } : {}) };
    const request = (scheme === 'https' ? https : http).get(options, (response) => {
      const socket = response.socket as Partial<tls.TLSSocket>;
      const fingerprint = scheme === 'https' ? socket.getPeerCertificate?.()?.fingerprint256 : undefined;
      response.resume();
      response.on('end', () => resolve({ fingerprint }));
    });
    request.on('error', (error: NodeJS.ErrnoException) => resolve({ error }));
  });
}

/** The server answered, and what it speaks is not TLS. Anything else is a server that is not there yet. */
const notTls = (error: NodeJS.ErrnoException | undefined) => !!error?.code && (error.code === 'EPROTO' || error.code.startsWith('ERR_SSL'));

// #26: rest-client.oidcCertificates looked its key up as written, while
// rest-client.certificates takes wildcards and any case. These run the real
// sign-in of {{$oidcAccessToken}}: the test plays the browser and the identity
// provider, and looks at the certificate the callback server of the extension
// presents.
describe('Rest Client · the certificate of the OIDC callback server', () => {
  /** The identity provider and the API, in one: `/token` gives a token, anything else says which one it was sent. */
  let provider: http.Server | undefined;
  let providerPort = 0;
  const tokenRequests: URLSearchParams[] = [];
  /** The paths asked of the API: none when the request was not sent. */
  const apiRequests: string[] = [];
  const warnings: string[] = [];
  /** Those about a certificate: another suite may still be showing a warning of its own. */
  const certificateWarnings = () => warnings.filter((w) => /certificate/i.test(w));
  let clipboardBefore: string | undefined;
  const originalOpenExternal = vscode.env.openExternal;
  const originalShowWarningMessage = vscode.window.showWarningMessage;
  /** The visit of the sign-in in course; nothing while the extension has not opened the browser. */
  let visited: Promise<Seen> | undefined;
  /** False for a browser that is opened and never comes back. */
  let browserComesBack = true;
  /** How many times the extension opened the browser for the sign-in in course. */
  let browserOpened = 0;
  /** The certificates in the settings of the sign-in in course: what its browser trusts. */
  let trusted: string[] = [];

  /**
   * Goes to the callback as the browser would after signing in. The server
   * starts once the browser has been opened, so it is tried until it answers.
   * If it does not speak TLS, the callback is delivered over plain HTTP all the
   * same, which no browser would do: without it the extension would wait for
   * the callback for ever, and the suites after this one with it.
   */
  async function visitCallback(port: number, state: string): Promise<Seen> {
    const pathAndQuery = `/?code=p114-code&state=${encodeURIComponent(state)}`;
    let overTls: Visit = { error: new Error('never tried') };
    for (let i = 0; i < 100; i++) {
      // By both addresses: where the server is reachable depends on the system.
      overTls = await get('https', i % 2 ? '::1' : LOOPBACK, port, pathAndQuery, trusted);
      if (!overTls.error) {
        return { overTls };
      }
      if (notTls(overTls.error)) {
        break;
      }
      await wait(100);
    }
    for (const host of [LOOPBACK, '::1']) {
      const overHttp = await get('http', host, port, pathAndQuery);
      if (!overHttp.error) {
        return { overTls, overHttp };
      }
    }
    return { overTls };
  }

  /**
   * Sends a request whose token comes from a sign-in with this callbackDomain.
   * Returns the response, what the browser saw, and the error Send Request
   * ended in, if it did. `certificates` are those the test put in the setting.
   */
  /** `port`: the one the callback is told, a free one when not given. `browser`: false for a browser that never comes back. */
  async function signIn(callbackDomain: string | undefined, mark: string, certificates: { pem: string }[], options: { port?: number; browser?: boolean; clientId?: string; renew?: boolean } = {}) {
    trusted = certificates.map((c) => c.pem);
    const port = options.port ?? await freePort();
    browserComesBack = options.browser ?? true;
    browserOpened = 0;
    const base = `http://${LOOPBACK}:${providerPort}`;
    const domain = callbackDomain ? ` callbackDomain:${callbackDomain}` : '';
    const token = `{{$oidcAccessToken ${options.renew === false ? '' : 'new '}clientId:${options.clientId ?? 'p114'}${domain} callbackPort:${port} authorizeEndpoint:${base}/authorize tokenEndpoint:${base}/token}}`;
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `GET ${base}/api/${mark}${BR}Authorization: Bearer ${token}${BR}` });
    await vscode.window.showTextDocument(doc, { preview: false });
    visited = undefined;
    tokenRequests.length = 0;
    apiRequests.length = 0;
    warnings.length = 0;
    const sent = Promise.resolve(vscode.commands.executeCommand('rest-client.request')).then(() => undefined, (error: Error) => error);
    // Send Request returns when the sign-in is over. If the callback never
    // arrived it would not: better a failure that says so than a timeout.
    const failure = await Promise.race([sent, wait(30000).then(() => new Error('Send Request did not return in 30 s: the sign-in is still waiting'))]);
    let response: string | undefined;
    for (let i = 0; i < 40 && !failure && !response; i++) {
      response = vscode.workspace.textDocuments.find((d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes(mark))?.getText();
      if (!response) {
        await wait(250);
      }
    }
    // Through a function: the compiler does not see that the stub of the browser assigns `visited`.
    const pending = ((): Promise<Seen> | undefined => visited)();
    // The visit gives up by itself in some 15 s; the limit here is for the day it does not.
    const seen = pending && await Promise.race([pending, wait(20000).then((): Seen => ({ overTls: { error: new Error('the visit to the callback did not end in 20 s') } }))]);
    return { port, response, failure, seen };
  }

  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    assert.ok(ext, 'the extension is not loaded');
    await ext!.activate();
    await setting('previewResponseInUntitledDocument', true);
    await setting('previewResponsePanelTakeFocus', false);

    const server = http.createServer((q, r) => {
      let body = '';
      q.on('data', (chunk) => { body += chunk; });
      q.on('end', () => {
        r.setHeader('content-type', 'application/json');
        if (q.url === '/token') {
          tokenRequests.push(new URLSearchParams(body));
          const form = new URLSearchParams(body);
          // #120: refreshing. A good refresh token gives a new token, and no new refresh token, as providers that do not rotate it.
          if (form.get('grant_type') === 'refresh_token') {
            r.statusCode = form.get('refresh_token') === 'p120-good' ? 200 : 400;
            return r.end(JSON.stringify(r.statusCode === 200 ? { access_token: 'p120-refreshed' } : { error: 'invalid_grant' }));
          }
          // A token already expired, with a refresh token that works or one that does not.
          if (form.get('client_id')?.startsWith('p120-refresh')) {
            const expired = ['{"alg":"HS256"}', '{"exp":1}'].map(part => Buffer.from(part).toString('base64url')).join('.') + '.c2ln';
            return r.end(JSON.stringify({ access_token: expired, refresh_token: form.get('client_id') === 'p120-refresh' ? 'p120-good' : 'p120-bad' }));
          }
          // #120: a provider that gives no token, for this client only.
          if (new URLSearchParams(body).get('client_id') === 'p120-no-token') {
            r.statusCode = 400;
            return r.end(JSON.stringify({ error: 'invalid_grant' }));
          }
          return r.end(JSON.stringify({ access_token: 'p114-token', refresh_token: 'p114-refresh' }));
        }
        apiRequests.push(q.url ?? '');
        r.end(JSON.stringify({ path: q.url, authorization: q.headers.authorization ?? null }));
      });
    });
    providerPort = await new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, LOOPBACK, () => resolve((server.address() as net.AddressInfo).port));
    });
    provider = server;

    // The variable copies the token to the clipboard: the text that was there comes back at the end.
    clipboardBefore = await vscode.env.clipboard.readText();

    // The test is the browser: instead of opening one, it goes to the callback
    // itself. The test and the extension share the same `vscode`; if one day
    // they do not, no visit is recorded and the tests fail.
    (vscode.env as { openExternal: unknown }).openExternal = async (target: vscode.Uri) => {
      const query = new URLSearchParams(target.query);
      const redirect = query.get('redirect_uri');
      if (target.authority !== `${LOOPBACK}:${providerPort}` || !redirect) {
        return originalOpenExternal.call(vscode.env, target);
      }
      browserOpened++;
      if (browserComesBack) {
        visited = visitCallback(Number(new URL(redirect).port), query.get('state') ?? '');
      }
      return true;
    };
    (vscode.window as { showWarningMessage: unknown }).showWarningMessage = (message: string, ...rest: unknown[]) => {
      warnings.push(message);
      return (originalShowWarningMessage as (...all: unknown[]) => unknown).call(vscode.window, message, ...rest);
    };
  });

  after(async () => {
    (vscode.env as { openExternal: unknown }).openExternal = originalOpenExternal;
    (vscode.window as { showWarningMessage: unknown }).showWarningMessage = originalShowWarningMessage;
    if (clipboardBefore !== undefined) {
      await vscode.env.clipboard.writeText(clipboardBefore);
    }
    await setting('oidcCertificates', undefined);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    if (provider) {
      const server = provider;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('P-114 · a wildcard key in another case gives its certificate to the callback server, and the sign-in ends with the token in the request', async function () {
    this.timeout(60000);
    const certificate = certificateInFiles('wildcard');
    await setting('oidcCertificates', { '*.EXAMPLE.test': { cert: certificate.cert, key: certificate.key } });

    const { port, response, failure, seen } = await signIn('Login.example.test', 'p114-wildcard', [certificate]);

    assert.strictEqual(failure, undefined, `Send Request ended in an error: ${failure?.message}`);
    assert.ok(seen, 'the extension did not open the browser for the sign-in');
    assert.strictEqual(seen.overTls.error, undefined, `the callback server did not speak TLS: ${seen.overTls.error?.code} ${seen.overTls.error?.message}; warnings: ${JSON.stringify(warnings)}`);
    assert.strictEqual(seen.overTls.fingerprint, certificate.fingerprint, 'the certificate served is the one of the wildcard key');
    assert.strictEqual(seen.overHttp, undefined);
    assert.strictEqual(tokenRequests.length, 1, 'the code was exchanged once');
    assert.strictEqual(tokenRequests[0].get('code'), 'p114-code');
    assert.strictEqual(tokenRequests[0].get('redirect_uri'), `https://Login.example.test:${port}`);
    assert.ok(response && /"authorization":\s*"Bearer p114-token"/.test(response), `the request carried the token: ${response?.slice(0, 300)}`);
    assert.deepStrictEqual(certificateWarnings(), []);
  });

  it('P-114 · two keys that differ only in case and name different certificates stop the sign-in: the error names both, and the browser is never opened', async function () {
    this.timeout(60000);
    const one = certificateInFiles('one');
    const other = certificateInFiles('other');
    await setting('oidcCertificates', {
      'login.example.test': { cert: one.cert, key: one.key },
      'LOGIN.example.test': { cert: other.cert, key: other.key },
    });

    const { port, response, failure, seen } = await signIn('login.example.test', 'p114-conflict', [one, other]);

    assert.ok(failure, `Send Request ended without an error; the response: ${response?.slice(0, 200)}`);
    assert.ok(failure.message.includes('rest-client.oidcCertificates'), failure.message);
    assert.ok(failure.message.includes('"login.example.test"') && failure.message.includes('"LOGIN.example.test"'), failure.message);
    assert.ok(![one.cert, one.key, other.cert, other.key].some((file) => failure.message.includes(file)), 'the error says nothing of the files');
    assert.strictEqual(seen, undefined, 'the browser was not opened');
    assert.deepStrictEqual(apiRequests, [], 'the request was not sent');
    assert.strictEqual(tokenRequests.length, 0);
    // And nothing was left listening for a callback that cannot come.
    assert.strictEqual((await get('http', LOOPBACK, port, '/')).error?.code, 'ECONNREFUSED');
  });

  // #120: with a domain the callback is https, and a server over plain HTTP
  // never received it; the sign-in waited for ever. Now it stops before the
  // browser is opened, and says why.
  it('P-114 · P-120 · a domain whose only key carries a port has no certificate: the sign-in stops before the browser, and says the key with the port cannot match', async function () {
    this.timeout(60000);
    const certificate = certificateInFiles('with-port');
    await setting('oidcCertificates', { 'login.example.test:7777': { cert: certificate.cert, key: certificate.key } });

    const { port, failure } = await signIn('login.example.test', 'p114-port', [certificate]);

    assert.ok(failure, 'Send Request ended without an error');
    assert.ok(failure.message.includes('No certificates found for login.example.test in rest-client.oidcCertificates'), failure.message);
    assert.ok(failure.message.includes('without a port') && failure.message.includes('"login.example.test:7777"'), failure.message);
    assert.strictEqual(browserOpened, 0, 'the browser was not opened');
    assert.deepStrictEqual(apiRequests, [], 'the request was not sent');
    assert.strictEqual((await get('http', LOOPBACK, port, '/')).error?.code, 'ECONNREFUSED', 'nothing is left listening');
  });

  it('P-120 · a certificate file that is not one: the server cannot start, and the sign-in says so before the browser', async function () {
    this.timeout(60000);
    await setting('oidcCertificates', { 'login.example.test': { cert: write('oidc/not-a-certificate.pem', 'nothing here'), key: write('oidc/not-a-key.key', 'nor here') } });

    const { failure } = await signIn('login.example.test', 'p120-bad-certificate', []);

    assert.ok(failure && failure.message.startsWith('The server for the callback of the sign-in did not start: '), failure?.message);
    assert.strictEqual(browserOpened, 0, 'the browser was not opened');
    assert.deepStrictEqual(apiRequests, []);
  });

  it('P-120 · the port of the callback taken: the sign-in says so, instead of listening on another one the provider does not know', async function () {
    this.timeout(60000);
    await setting('oidcCertificates', undefined);
    const taken = net.createServer();
    const port = await new Promise<number>((resolve) => taken.listen(0, () => resolve((taken.address() as net.AddressInfo).port)));
    try {
      const { failure } = await signIn(undefined, 'p120-port-taken', [], { port });
      assert.ok(failure && failure.message.includes(`port ${port} is taken`), failure?.message);
      assert.strictEqual(browserOpened, 0, 'the browser was not opened');
    } finally {
      await new Promise<void>((resolve) => taken.close(() => resolve()));
    }
  });

  it('P-120 · a browser that never comes back: the sign-in ends after its time limit, says so, and frees the port', async function () {
    this.timeout(60000);
    await setting('oidcCertificates', undefined);
    process.env.RC_TEST_OIDC_WAIT_MS = '3000';
    try {
      const started = Date.now();
      const { port, failure } = await signIn(undefined, 'p120-no-callback', [], { browser: false });
      assert.ok(failure && failure.message.includes('The sign-in was not completed in the browser within 3 seconds.'), failure?.message);
      assert.ok(Date.now() - started < 20000, 'it ended by its limit');
      assert.strictEqual(browserOpened, 1);
      assert.deepStrictEqual(apiRequests, [], 'the request was not sent');
      assert.strictEqual((await get('http', LOOPBACK, port, '/')).error?.code, 'ECONNREFUSED', 'the port was freed');
    } finally {
      delete process.env.RC_TEST_OIDC_WAIT_MS;
    }
  });

  it('P-120 · a second sign-in while one waits takes its place, instead of finding the port taken by the extension', async function () {
    this.timeout(60000);
    await setting('oidcCertificates', undefined);
    const port = await freePort();
    const first = signIn(undefined, 'p120-first', [], { port, browser: false });
    for (let i = 0; i < 100 && browserOpened === 0; i++) {
      await wait(50);
    }
    assert.strictEqual(browserOpened, 1, 'the first sign-in opened the browser');
    const firstEnded = first.then(r => r.failure);
    // The second one, on the same port, and this time the browser comes back.
    const second = await signIn(undefined, 'p120-second', [], { port });
    assert.strictEqual(second.failure, undefined, `the second ended in an error: ${second.failure?.message}`);
    assert.ok(second.response && /"authorization":\s*"Bearer p114-token"/.test(second.response), second.response?.slice(0, 200));
    const failure = await firstEnded;
    assert.ok(failure && failure.message.includes('A newer sign-in took the place of this one.'), failure?.message);
  });

  it('P-120 · an expired token is refreshed without a new sign-in, by a provider that sends no new refresh token', async function () {
    this.timeout(60000);
    await setting('oidcCertificates', undefined);
    const port = await freePort();
    const signedIn = await signIn(undefined, 'p120-refresh-1', [], { port, clientId: 'p120-refresh' });
    assert.strictEqual(signedIn.failure, undefined, signedIn.failure?.message);
    const refreshed = await signIn(undefined, 'p120-refresh-2', [], { port, clientId: 'p120-refresh', renew: false });
    assert.strictEqual(refreshed.failure, undefined, refreshed.failure?.message);
    assert.strictEqual(browserOpened, 0, 'no sign-in: the token was refreshed');
    assert.ok(refreshed.response && /"authorization":\s*"Bearer p120-refreshed"/.test(refreshed.response), refreshed.response?.slice(0, 200));
  });

  it('P-120 · an expired token whose refresh fails: the user signs in again, instead of every request failing', async function () {
    this.timeout(60000);
    await setting('oidcCertificates', undefined);
    const port = await freePort();
    const signedIn = await signIn(undefined, 'p120-refresh-bad-1', [], { port, clientId: 'p120-refresh-bad' });
    assert.strictEqual(signedIn.failure, undefined, signedIn.failure?.message);
    const again = await signIn(undefined, 'p120-refresh-bad-2', [], { port, clientId: 'p120-refresh-bad', renew: false });
    assert.strictEqual(again.failure, undefined, again.failure?.message);
    assert.strictEqual(browserOpened, 1, 'a new sign-in in the browser');
  });

  it('P-120 · a provider that gives no token: the request is not sent with an empty Bearer, and the error says what the provider answered', async function () {
    this.timeout(60000);
    await setting('oidcCertificates', undefined);
    const { failure } = await signIn(undefined, 'p120-no-token', [], { clientId: 'p120-no-token' });
    assert.ok(failure && failure.message.includes('The provider gave no access token: 400 {"error":"invalid_grant"}'), failure?.message);
    assert.strictEqual(tokenRequests.length, 1, 'the code was exchanged');
    assert.deepStrictEqual(apiRequests, [], 'the request was not sent');
  });

  it('P-114 · without a callbackDomain no certificate is looked up: the callback is plain HTTP on localhost, whatever the setting holds', async function () {
    this.timeout(60000);
    const certificate = certificateInFiles('unused');
    await setting('oidcCertificates', { 'localhost': { cert: certificate.cert, key: certificate.key }, '**.test': { cert: certificate.cert, key: certificate.key } });

    const { port, response, failure, seen } = await signIn(undefined, 'p114-no-domain', [certificate]);

    assert.strictEqual(failure, undefined, `Send Request ended in an error: ${failure?.message}`);
    assert.ok(seen, 'the extension did not open the browser for the sign-in');
    assert.ok(notTls(seen.overTls.error), `the server answers, and not over TLS: ${seen.overTls.error?.code} ${seen.overTls.fingerprint}`);
    assert.ok(seen.overHttp && !seen.overHttp.error, 'the callback is received over plain HTTP');
    assert.strictEqual(tokenRequests.length, 1, 'the code was exchanged once');
    assert.strictEqual(tokenRequests[0].get('redirect_uri'), `http://localhost:${port}`);
    assert.ok(response && /"authorization":\s*"Bearer p114-token"/.test(response), `the request carried the token: ${response?.slice(0, 300)}`);
    assert.deepStrictEqual(certificateWarnings(), []);
  });
});
