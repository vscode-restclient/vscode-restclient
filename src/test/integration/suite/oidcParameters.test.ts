import * as assert from 'assert';
import * as http from 'http';
import * as net from 'net';
import * as vscode from 'vscode';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BR = String.fromCharCode(10);
const LOOPBACK = '127.0.0.1';

const setting = (key: string, value: unknown) =>
  vscode.workspace.getConfiguration('rest-client').update(key, value, vscode.ConfigurationTarget.Global);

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

/** One GET over plain HTTP: whether somebody answered. */
function reached(host: string, port: number, pathAndQuery: string): Promise<boolean> {
  return new Promise((resolve) => {
    const request = http.get({ host, port, path: pathAndQuery, agent: false }, (response) => {
      response.resume();
      response.on('end', () => resolve(true));
    });
    request.on('error', () => resolve(false));
  });
}

// #118: `scopes:openid,profile,email audience:api://x` asked for `openid`
// alone and no audience, and a parameter out of the fixed order was dropped
// with those after it. These run the real sign-in of {{$oidcAccessToken}}: the
// test plays the browser and the identity provider, and looks at what the
// extension asks the provider for.
describe('Rest Client · the parameters of {{$oidcAccessToken}}', () => {
  /** The identity provider and the API, in one: `/token` gives a token, anything else says which one it was sent. */
  let provider: http.Server | undefined;
  let providerPort = 0;
  /** What the browser was sent to, one per sign-in: the query of the authorize endpoint. */
  const authorizeRequests: URLSearchParams[] = [];
  /** The paths asked of the API: none when the request was not sent. */
  const apiRequests: string[] = [];
  const errors: string[] = [];
  let clipboardBefore: string | undefined;
  const originalOpenExternal = vscode.env.openExternal;
  const originalShowErrorMessage = vscode.window.showErrorMessage;

  /** Goes to the callback as the browser would after signing in, once the server of the extension answers. */
  async function visitCallback(port: number, state: string): Promise<void> {
    const pathAndQuery = `/?code=p118-code&state=${encodeURIComponent(state)}`;
    for (let i = 0; i < 100; i++) {
      // By both addresses: where the server is reachable depends on the system.
      if (await reached(i % 2 ? '::1' : LOOPBACK, port, pathAndQuery)) {
        return;
      }
      await wait(100);
    }
  }

  /**
   * Sends a request whose token comes from `{{$oidcAccessToken …}}` with these
   * parameters. The test adds a free port and the two endpoints where
   * `<endpoints>` is written, or at the end; with `bare`, nowhere. Returns the
   * response with the mark, if one came. `authorizeQuery` is a query the
   * authorize endpoint is written with, as some providers ask.
   */
  async function send(parameters: string, mark: string, bare = false, authorizeQuery = ''): Promise<string | undefined> {
    const base = `http://${LOOPBACK}:${providerPort}`;
    const endpoints = bare ? '' : `callbackPort:${await freePort()} authorizeEndpoint:${base}/authorize${authorizeQuery} tokenEndpoint:${base}/token`;
    const written = parameters.includes('<endpoints>') ? parameters.replace('<endpoints>', endpoints) : `${parameters} ${endpoints}`;
    const token = `{{$oidcAccessToken ${written.trim()}}}`;
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `GET ${base}/api/${mark}${BR}Authorization: Bearer ${token}${BR}` });
    await vscode.window.showTextDocument(doc, { preview: false });
    authorizeRequests.length = 0;
    apiRequests.length = 0;
    errors.length = 0;
    const sent = Promise.resolve(vscode.commands.executeCommand('rest-client.request')).then(() => undefined, (error: Error) => error);
    const failure = await Promise.race([sent, wait(30000).then(() => new Error('Send Request did not return in 30 s: the sign-in is still waiting'))]);
    assert.strictEqual(failure, undefined, `Send Request ended in an error: ${failure?.message}`);
    let response: string | undefined;
    for (let i = 0; i < 40 && !response && errors.length === 0; i++) {
      response = vscode.workspace.textDocuments.find((d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes(mark))?.getText();
      if (!response) {
        await wait(250);
      }
    }
    return response;
  }

  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    assert.ok(ext, 'the extension is not loaded');
    await ext!.activate();
    await setting('previewResponseInUntitledDocument', true);
    await setting('previewResponsePanelTakeFocus', false);

    const server = http.createServer((q, r) => {
      q.resume();
      q.on('end', () => {
        r.setHeader('content-type', 'application/json');
        if (q.url === '/token') {
          return r.end(JSON.stringify({ access_token: 'p118-token', refresh_token: 'p118-refresh' }));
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

    // The test is the browser: it notes where it was sent, and goes to the
    // callback itself. The test and the extension share the same `vscode`.
    (vscode.env as { openExternal: unknown }).openExternal = async (target: vscode.Uri) => {
      const query = new URLSearchParams(target.query);
      const redirect = query.get('redirect_uri');
      if (target.authority !== `${LOOPBACK}:${providerPort}` || !redirect) {
        // Not the provider of the test: no real browser is opened from here.
        errors.push(`the browser was sent to ${target.toString(true)}`);
        return false;
      }
      authorizeRequests.push(query);
      void visitCallback(Number(new URL(redirect).port), query.get('state') ?? '');
      return true;
    };
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage = (message: string, ...rest: unknown[]) => {
      errors.push(message);
      return (originalShowErrorMessage as (...all: unknown[]) => unknown).call(vscode.window, message, ...rest);
    };
  });

  after(async () => {
    (vscode.env as { openExternal: unknown }).openExternal = originalOpenExternal;
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage = originalShowErrorMessage;
    if (clipboardBefore !== undefined) {
      await vscode.env.clipboard.writeText(clipboardBefore);
    }
    await setting('oidcScopes', undefined);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    if (provider) {
      const server = provider;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('P-118 · a list of scopes separated by commas reaches the provider whole, and the audience after it too', async function () {
    this.timeout(60000);
    await setting('oidcScopes', undefined);

    // In the order the old expression wanted: only the commas are new here.
    const response = await send('new clientId:p118-app <endpoints> scopes:openid,profile,email audience:api://p118', 'p118-list');

    assert.deepStrictEqual(errors, []);
    assert.strictEqual(authorizeRequests.length, 1, 'the browser was opened once');
    assert.strictEqual(authorizeRequests[0].get('scope'), 'email openid profile');
    assert.strictEqual(authorizeRequests[0].get('resource'), 'api://p118');
    assert.strictEqual(authorizeRequests[0].get('client_id'), 'p118-app');
    assert.ok(response && /"authorization":\s*"Bearer p118-token"/.test(response), `the request carried the token: ${response?.slice(0, 300)}`);
  });

  it('P-118 · the parameters are read in any order: none is dropped for coming before another', async function () {
    this.timeout(60000);
    await setting('oidcScopes', undefined);

    const response = await send('audience:api://p118-order scopes:openid <endpoints> clientId:p118-app new', 'p118-order');

    assert.deepStrictEqual(errors, []);
    assert.strictEqual(authorizeRequests.length, 1, 'the browser was opened once');
    assert.strictEqual(authorizeRequests[0].get('scope'), 'openid');
    assert.strictEqual(authorizeRequests[0].get('resource'), 'api://p118-order');
    assert.strictEqual(authorizeRequests[0].get('client_id'), 'p118-app');
    assert.ok(response && /"authorization":\s*"Bearer p118-token"/.test(response), `the request carried the token: ${response?.slice(0, 300)}`);
  });

  it('P-118 · an authorize endpoint written with a query of its own keeps it, and the parameters of the sign-in are added to it', async function () {
    this.timeout(60000);
    await setting('oidcScopes', undefined);

    const response = await send('new clientId:p118-app', 'p118-query', false, '?tenant=p118&policy=susi');

    assert.deepStrictEqual(errors, []);
    assert.strictEqual(authorizeRequests.length, 1, 'the browser was opened once');
    assert.strictEqual(authorizeRequests[0].get('tenant'), 'p118');
    assert.strictEqual(authorizeRequests[0].get('policy'), 'susi');
    assert.strictEqual(authorizeRequests[0].get('response_type'), 'code');
    assert.strictEqual(authorizeRequests[0].get('client_id'), 'p118-app');
    assert.ok(response && /"authorization":\s*"Bearer p118-token"/.test(response), `the request carried the token: ${response?.slice(0, 300)}`);
  });

  it('P-118 · the scopes of the setting are added to those of the variable, and alone they carry no empty scope before them', async function () {
    this.timeout(60000);
    await setting('oidcScopes', ['offline_access']);

    await send('new clientId:p118-app <endpoints> scopes:openid', 'p118-added');
    assert.strictEqual(authorizeRequests.length, 1, JSON.stringify(errors));
    assert.strictEqual(authorizeRequests[0].get('scope'), 'offline_access openid');

    await send('new clientId:p118-app', 'p118-setting-alone');
    assert.strictEqual(authorizeRequests.length, 1, JSON.stringify(errors));
    assert.strictEqual(authorizeRequests[0].get('scope'), 'offline_access');
  });

  it('P-118 · a scope after a space stops the request: the browser is not opened, nothing is sent, and the error names the word', async function () {
    this.timeout(60000);
    await setting('oidcScopes', undefined);

    const response = await send('new clientId:p118-app <endpoints> scopes:openid profile audience:api://p118', 'p118-space');

    assert.strictEqual(response, undefined, 'no response');
    assert.deepStrictEqual(authorizeRequests.length, 0, 'the browser was not opened');
    assert.deepStrictEqual(apiRequests, [], 'the request was not sent');
    assert.strictEqual(errors.length, 1, JSON.stringify(errors));
    assert.ok(errors[0].startsWith('Not sent, unresolved: $oidcAccessToken'), errors[0]);
    assert.ok(errors[0].includes('it does not understand "profile"'), errors[0]);
    assert.ok(errors[0].includes('scopes separated by commas'), errors[0]);
  });

  it('P-118 · the variable alone, as the completion writes it, is not a sign-in to nowhere: the error says what it needs', async function () {
    this.timeout(60000);

    const response = await send('', 'p118-bare', true);

    assert.strictEqual(response, undefined, 'no response');
    assert.deepStrictEqual(authorizeRequests.length, 0, 'the browser was not opened');
    assert.deepStrictEqual(apiRequests, [], 'the request was not sent');
    assert.strictEqual(errors.length, 1, JSON.stringify(errors));
    assert.ok(errors[0].includes('it needs clientId:, authorizeEndpoint:, tokenEndpoint:'), errors[0]);
  });
});
