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
  async function signIn(callbackDomain: string | undefined, mark: string, certificates: { pem: string }[]) {
    trusted = certificates.map((c) => c.pem);
    const port = await freePort();
    const base = `http://${LOOPBACK}:${providerPort}`;
    const domain = callbackDomain ? ` callbackDomain:${callbackDomain}` : '';
    const token = `{{$oidcAccessToken new clientId:p114${domain} callbackPort:${port} authorizeEndpoint:${base}/authorize tokenEndpoint:${base}/token}}`;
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
      visited = visitCallback(Number(new URL(redirect).port), query.get('state') ?? '');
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

  it('P-114 · a domain whose only key carries a port has no certificate: plain HTTP, and the warning says that the key with the port cannot match', async function () {
    this.timeout(60000);
    const certificate = certificateInFiles('with-port');
    await setting('oidcCertificates', { 'login.example.test:7777': { cert: certificate.cert, key: certificate.key } });

    const { failure, seen } = await signIn('login.example.test', 'p114-port', [certificate]);

    // The test delivers the callback over plain HTTP, which a browser would
    // not do: that is why Send Request returns here at all.
    assert.strictEqual(failure, undefined, `Send Request ended in an error: ${failure?.message}`);
    assert.ok(seen, 'the extension did not open the browser for the sign-in');
    assert.ok(notTls(seen.overTls.error), `the server answers, and not over TLS: ${seen.overTls.error?.code} ${seen.overTls.fingerprint}`);
    assert.ok(seen.overHttp && !seen.overHttp.error, 'the server is plain HTTP');
    const about = certificateWarnings();
    assert.strictEqual(about.length, 1, JSON.stringify(warnings));
    assert.ok(about[0].includes('No certificates found for login.example.test'), about[0]);
    assert.ok(about[0].includes('without a port') && about[0].includes('"login.example.test:7777"'), about[0]);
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
