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

/** A certificate and its key in files of the workspace, and the fingerprint a client sees when it is served. */
function certificateInFiles(name: string): { cert: string; key: string; fingerprint: string } {
  const made = selfSignedCertificate();
  return {
    cert: write(`oidc/${name}.pem`, made.cert),
    key: write(`oidc/${name}.key`, made.key),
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

/** What one GET to the callback server gave: the certificate it presented, or why there was no TLS. */
interface Visit {
  fingerprint?: string;
  error?: NodeJS.ErrnoException;
}

function get(scheme: 'https' | 'http', host: string, port: number, pathAndQuery: string): Promise<Visit> {
  return new Promise((resolve) => {
    const options = { host, port, path: pathAndQuery, rejectUnauthorized: false, agent: false };
    const request = (scheme === 'https' ? https : http).get(options, (response) => {
      const socket = response.socket as Partial<tls.TLSSocket>;
      const fingerprint = scheme === 'https' ? socket.getPeerCertificate?.()?.fingerprint256 : undefined;
      response.resume();
      response.on('end', () => resolve({ fingerprint }));
    });
    request.on('error', (error: NodeJS.ErrnoException) => resolve({ error }));
  });
}

// #26: rest-client.oidcCertificates looked its key up as written, while
// rest-client.certificates takes wildcards and any case. These run the real
// sign-in of {{$oidcAccessToken}}: the test plays the browser and the identity
// provider, and looks at the certificate the callback server of the extension
// presents.
describe('Rest Client · the certificate of the OIDC callback server', () => {
  /** The identity provider and the API, in one: `/token` gives a token, anything else says which one it was sent. */
  let provider: http.Server;
  let providerPort: number;
  const tokenRequests: URLSearchParams[] = [];
  const warnings: string[] = [];
  let clipboardBefore = '';
  const originalOpenExternal = vscode.env.openExternal;
  const originalShowWarningMessage = vscode.window.showWarningMessage;
  /** What the browser of the test saw at the callback of the sign-in in course. */
  let visited: Promise<{ overTls: Visit; overHttp?: Visit }> | undefined;

  /**
   * Goes to the callback as the browser would after signing in. The server
   * starts once the browser has been opened, so it is tried until it answers.
   * If it does not speak TLS, the callback is delivered over plain HTTP all the
   * same: otherwise the extension would wait for it for ever.
   */
  async function visitCallback(port: number, state: string): Promise<{ overTls: Visit; overHttp?: Visit }> {
    const pathAndQuery = `/?code=p114-code&state=${encodeURIComponent(state)}`;
    let overTls: Visit = { error: new Error('never tried') };
    for (let i = 0; i < 80; i++) {
      // By both addresses: where the server is reachable depends on the system.
      overTls = await get('https', i % 2 ? '::1' : LOOPBACK, port, pathAndQuery);
      if (!overTls.error) {
        return { overTls };
      }
      if (overTls.error.code !== 'ECONNREFUSED' && overTls.error.code !== 'EADDRNOTAVAIL') {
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

  /** Sends a request whose token comes from a sign-in with this callbackDomain, and returns the response and what the browser saw. */
  async function signIn(callbackDomain: string, mark: string) {
    const port = await freePort();
    const base = `http://${LOOPBACK}:${providerPort}`;
    const token = `{{$oidcAccessToken new clientId:p114 callbackDomain:${callbackDomain} callbackPort:${port} authorizeEndpoint:${base}/authorize tokenEndpoint:${base}/token}}`;
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `GET ${base}/api/${mark}${BR}Authorization: Bearer ${token}${BR}` });
    await vscode.window.showTextDocument(doc, { preview: false });
    visited = undefined;
    tokenRequests.length = 0;
    warnings.length = 0;
    await vscode.commands.executeCommand('rest-client.request');
    let response: string | undefined;
    for (let i = 0; i < 80 && !response; i++) {
      await wait(250);
      response = vscode.workspace.textDocuments.find((d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes(mark))?.getText();
    }
    assert.ok(visited, 'the extension did not open the browser for the sign-in');
    const seen = await (visited as Promise<{ overTls: Visit; overHttp?: Visit }>);
    return { port, response, ...seen };
  }

  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    assert.ok(ext, 'the extension is not loaded');
    await ext!.activate();
    await setting('previewResponseInUntitledDocument', true);
    await setting('previewResponsePanelTakeFocus', false);

    provider = http.createServer((q, r) => {
      let body = '';
      q.on('data', (chunk) => { body += chunk; });
      q.on('end', () => {
        r.setHeader('content-type', 'application/json');
        if (q.url === '/token') {
          tokenRequests.push(new URLSearchParams(body));
          return r.end(JSON.stringify({ access_token: 'p114-token', refresh_token: 'p114-refresh' }));
        }
        r.end(JSON.stringify({ path: q.url, authorization: q.headers.authorization ?? null }));
      });
    });
    providerPort = await new Promise<number>((resolve, reject) => {
      provider.once('error', reject);
      provider.listen(0, LOOPBACK, () => resolve((provider.address() as net.AddressInfo).port));
    });

    // The variable copies the token to the clipboard: what was there comes back at the end.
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
    await vscode.env.clipboard.writeText(clipboardBefore);
    await setting('oidcCertificates', undefined);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await new Promise<void>((resolve) => provider.close(() => resolve()));
  });

  it('P-114 · a wildcard key in another case gives its certificate to the callback server, and the sign-in ends with the token in the request', async function () {
    this.timeout(60000);
    const certificate = certificateInFiles('wildcard');
    await setting('oidcCertificates', { '*.EXAMPLE.test': { cert: certificate.cert, key: certificate.key } });

    const { port, response, overTls, overHttp } = await signIn('Login.example.test', 'p114-wildcard');

    assert.strictEqual(overTls.error, undefined, `the callback server did not speak TLS: ${overTls.error?.code} ${overTls.error?.message}; warnings: ${JSON.stringify(warnings)}`);
    assert.strictEqual(overTls.fingerprint, certificate.fingerprint, 'the certificate served is the one of the wildcard key');
    assert.strictEqual(overHttp, undefined);
    assert.strictEqual(tokenRequests.length, 1, 'the code was exchanged once');
    assert.strictEqual(tokenRequests[0].get('code'), 'p114-code');
    assert.strictEqual(tokenRequests[0].get('redirect_uri'), `https://Login.example.test:${port}`);
    assert.ok(response && /"authorization":\s*"Bearer p114-token"/.test(response), `the request carried the token: ${response?.slice(0, 300)}`);
    assert.deepStrictEqual(warnings, []);
  });

  it('P-114 · two keys that differ only in case and name different certificates are a conflict: a warning names both, and the server gets neither', async function () {
    this.timeout(60000);
    const one = certificateInFiles('one');
    const other = certificateInFiles('other');
    await setting('oidcCertificates', {
      'login.example.test': { cert: one.cert, key: one.key },
      'LOGIN.example.test': { cert: other.cert, key: other.key },
    });

    const { overTls, overHttp } = await signIn('login.example.test', 'p114-conflict');

    assert.ok(overTls.error, `no certificate is served: ${overTls.fingerprint}`);
    assert.ok(overHttp && !overHttp.error, 'the server answers over plain HTTP, as it does without a certificate');
    const conflict = warnings.filter((w) => w.includes('rest-client.oidcCertificates'));
    assert.strictEqual(conflict.length, 1, `one warning about the setting: ${JSON.stringify(warnings)}`);
    assert.ok(conflict[0].includes('"login.example.test"') && conflict[0].includes('"LOGIN.example.test"'), conflict[0]);
    assert.ok(![one.cert, one.key, other.cert, other.key].some((file) => conflict[0].includes(file)), 'the warning says nothing of the files');
  });
});
