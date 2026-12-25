import * as assert from 'assert';
import * as net from 'net';
import * as vscode from 'vscode';

const PORT = process.env.RC_TEST_PORT!;
const BASE = `http://[::1]:${PORT}`;
/** The same server by name: this is what exercises the resolution of localhost. */
const BASE_LOCALHOST = `http://localhost:${PORT}`;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BR = String.fromCharCode(10);

/**
 * Opens a .http in the editor, runs Send Request and returns the response.
 *
 * The extension REUSES the response document between requests, so looking for
 * "a new document" is no good: it waits for the mark unique to this very
 * request to show up.
 */
async function send(httpText: string, mark: string, seconds = 20): Promise<string> {
  const doc = await vscode.workspace.openTextDocument({ language: 'http', content: httpText });
  await vscode.window.showTextDocument(doc, { preview: false });
  await vscode.commands.executeCommand('rest-client.request');

  for (let i = 0; i < seconds * 4; i++) {
    await esperar(250);
    const response = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes(mark),
    );
    if (response) return response.getText();
  }
  const openDocs = vscode.workspace.textDocuments.map((d) => `${d.languageId}:${d.getText().slice(0, 50)}`).join(' | ');
  throw new Error(`no response with "${mark}" in ${seconds} s. Documents: ${openDocs}`);
}

const setSetting = (key: string, value: unknown) =>
  vscode.workspace.getConfiguration('rest-client').update(key, value, vscode.ConfigurationTarget.Global);

describe('Rest Client · real requests', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    assert.ok(ext, 'the extension is not loaded');
    await ext!.activate();
    await setSetting('previewResponseInUntitledDocument', true);
    // These tests cover the default path, where the response takes the focus.
    // Another suite running before leaves it false globally, so here it goes
    // back to the default instead of inheriting theirs.
    await setSetting('previewResponsePanelTakeFocus', undefined);
  });

  describe('the basics', () => {
    it('P-01 · GET simple', async () => {
      const t = await send(`GET ${BASE}/hola\n`, '/hola');
      assert.ok(t.includes('HTTP/1.1 200'), `no 200 in:\n${t.slice(0, 200)}`);
      assert.ok(/"path":\s*"\/hola"/.test(t), 'the server did not see the path');
    });

    it('P-02 · POST with headers and body', async () => {
      const t = await send(
        `POST ${BASE}/crear\nContent-Type: application/json\nX-Test: valor-de-prueba\n\n{"a":1}\n`,
        'valor-de-prueba',
      );
      assert.ok(/"method":\s*"POST"/.test(t), 'did not arrive as POST');
      assert.ok(t.includes('valor-de-prueba'), 'the header did not arrive');
      assert.ok(t.includes('{\\"a\\":1}') || t.includes('"a":1'), 'the body did not arrive');
    });

    it('P-03 · file variables', async () => {
      const t = await send(`@ruta = /desde-variable\nGET ${BASE}{{ruta}}\n`, '/desde-variable');
      assert.ok(t.includes('/desde-variable'), 'the variable was not substituted');
    });

    it('P-104 · quoted file variables lose their quotes and keep their blanks', async () => {
      const t = await send(
        `@ruta = '/entre-comillas'\n@relleno = "  con espacios  "\n@vacia = ""\nGET ${BASE}{{ruta}}\nX-Test: [{{relleno}}]{{vacia}}<\n`,
        '/entre-comillas',
      );
      assert.ok(/"path":\s*"\/entre-comillas"/.test(t), `the single quotes were sent:\n${t.slice(0, 300)}`);
      assert.ok(t.includes('[  con espacios  ]<'), `the double quotes or the blanks were not handled:\n${t.slice(0, 600)}`);
    });

    for (const written of ['GraphQL', 'graphql', 'GRAPHQL']) {
      it(`P-154 · X-Request-Type: ${written} sends the query as GraphQL`, async () => {
        const mark = `/graphql-${written}`;
        const t = await send(
          `POST ${BASE}${mark}\nContent-Type: application/json\nX-Request-Type: ${written}\n\nquery Item($id: ID) { item(id: $id) { name } }\n\n{ "id": 7 }\n`,
          mark,
        );
        // The echo shows the body as a JSON string, so its quotes come escaped.
        assert.ok(t.includes('\\"query\\":\\"query Item'), `the query was not wrapped:\n${t.slice(0, 600)}`);
        assert.ok(t.includes('\\"operationName\\":\\"Item\\"'), `no operation name:\n${t.slice(0, 600)}`);
        assert.ok(t.includes('\\"variables\\":{\\"id\\":7}'), `the variables were not parsed:\n${t.slice(0, 600)}`);
      });
    }

    it('P-08 · several requests separated by ###, the one under the cursor is sent', async () => {
      const t = await send(`GET ${BASE}/primera\n\n###\n\nGET ${BASE}/segunda\n`, '/primera');
      assert.ok(t.includes('/primera'), 'the request under the cursor must be the one sent');
      assert.ok(!t.includes('/segunda'), 'it must not send both');
    });
  });

  // No cURL command could be parsed: the parser called `default` on a module
  // that does not have it, and Send Request ended in a TypeError. Nothing sent
  // one in these tests, so nothing noticed. The outline of a file with a cURL
  // command went the same way: see symbols.test.ts.
  describe('cURL commands', () => {
    it('P-115 · a cURL command with only a URL is sent as a GET', async () => {
      const t = await send(`curl ${BASE}/curl-get\n`, '/curl-get');
      assert.ok(t.includes('HTTP/1.1 200'), `no 200 in:\n${t.slice(0, 200)}`);
      assert.ok(/"method":\s*"GET"/.test(t), `did not arrive as GET:\n${t.slice(0, 400)}`);
    });

    it('P-115 · -X, -H and -d give the method, a header and the body', async () => {
      const t = await send(
        `curl -X PUT -H 'X-Test: from-curl' -H 'Content-Type: application/json' -d '{"a":1}' ${BASE}/curl-put\n`,
        '/curl-put',
      );
      assert.ok(/"method":\s*"PUT"/.test(t), `did not arrive as PUT:\n${t.slice(0, 400)}`);
      assert.ok(/"header":\s*"from-curl"/.test(t), `the header did not arrive:\n${t.slice(0, 400)}`);
      assert.ok(t.includes('{\\"a\\":1}'), `the body did not arrive:\n${t.slice(0, 400)}`);
    });

    it('P-115 · -d without -X makes it a POST, and a command over several lines is one command', async () => {
      // The URL is on the second line: if the lines were not joined, what
      // would be taken for the URL is the backslash that ends the first.
      const t = await send(`curl -d 'a=1&b=2' \\\n  ${BASE}/curl-data\n`, '/curl-data');
      assert.ok(/"method":\s*"POST"/.test(t), `did not arrive as POST:\n${t.slice(0, 400)}`);
      assert.ok(/"received":\s*"a=1&b=2"/.test(t), `the body did not arrive:\n${t.slice(0, 400)}`);
    });

    it('P-115 · -u becomes Basic authentication', async () => {
      const t = await send(`curl -u user:pass ${BASE}/echo/curl-user\n`, '/echo/curl-user');
      assert.ok(/"authorization":\s*"Basic dXNlcjpwYXNz"/.test(t), `no Basic authorization in:\n${t.slice(0, 400)}`);
    });

    // #116: the commands people paste. How a command is read is covered piece
    // by piece in the unit tests (curl.test.ts); these are the ones of the
    // issue, sent for real.
    it('P-116 · an option that takes no value before the URL does not take the URL: -k, -s, --compressed', async () => {
      for (const [option, path] of [['-k', '/curl-k'], ['-s', '/curl-s'], ['-sS --compressed', '/curl-compressed']]) {
        const t = await send(`curl ${option} ${BASE}${path}\n`, path);
        assert.ok(/"method":\s*"GET"/.test(t), `${option}: did not arrive as GET:\n${t.slice(0, 300)}`);
      }
    });

    it('P-116 · an option that takes a value takes it, and the URL after it is the URL', async () => {
      const t = await send(`curl -o out.json --max-time 5 ${BASE}/curl-with-values\n`, '/curl-with-values');
      assert.ok(/"method":\s*"GET"/.test(t), `did not arrive as GET:\n${t.slice(0, 300)}`);
    });

    it('P-116 · -I after the URL sends a HEAD', async () => {
      // A HEAD has no body: the path comes back in a header, and the echo of a GET would carry its method.
      const t = await send(`curl ${BASE}/curl-head -I\n`, '/curl-head');
      assert.ok(t.includes('HTTP/1.1 200'), `no 200 in:\n${t.slice(0, 300)}`);
      assert.ok(!t.includes('"method"'), `a body arrived, so it was not a HEAD:\n${t.slice(0, 400)}`);
    });

    it('P-116 · the data arrives as written: a 0, two spaces inside quotes, and quotes escaped inside double quotes', async () => {
      const zero = await send(`curl -d 0 ${BASE}/curl-zero\n`, '/curl-zero');
      assert.ok(/"method":\s*"POST"/.test(zero) && /"received":\s*"0"/.test(zero), `-d 0:\n${zero.slice(0, 400)}`);
      const spaces = await send(`curl -d 'a  b' ${BASE}/curl-spaces\n`, '/curl-spaces');
      assert.ok(/"received":\s*"a  b"/.test(spaces), `two spaces:\n${spaces.slice(0, 400)}`);
      const quotes = await send(`curl -d "{\\"a\\":1}" ${BASE}/curl-quotes\n`, '/curl-quotes');
      assert.ok(quotes.includes('"received": "{\\"a\\":1}"'), `escaped quotes:\n${quotes.slice(0, 400)}`);
    });

    it('P-116 · a command that cannot be sent as curl would send it is not sent, and an error says why', async () => {
      const errors: string[] = [];
      const original = vscode.window.showErrorMessage;
      (vscode.window as { showErrorMessage: unknown }).showErrorMessage = (message: string, ...rest: unknown[]) => {
        errors.push(message);
        return (original as (...all: unknown[]) => unknown).call(vscode.window, message, ...rest);
      };
      /** Send Request on the command; what was said, and whether a response with the mark came. */
      const refused = async (command: string, mark: string) => {
        errors.length = 0;
        const doc = await vscode.workspace.openTextDocument({ language: 'http', content: command + '\n' });
        await vscode.window.showTextDocument(doc, { preview: false });
        await vscode.commands.executeCommand('rest-client.request');
        await esperar(1500);
        const arrived = vscode.workspace.textDocuments.some((d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes(mark));
        return { said: [...errors], arrived };
      };
      try {
        const taken = await refused(`curl -o ${BASE}/curl-taken`, '/curl-taken');
        assert.strictEqual(taken.arrived, false, 'nothing was sent');
        assert.strictEqual(taken.said.length, 1, JSON.stringify(taken.said));
        assert.ok(taken.said[0].includes('has no URL') && taken.said[0].includes('-o') && taken.said[0].includes('/curl-taken'), taken.said[0]);

        const form = await refused(`curl -F file=@a.bin ${BASE}/curl-form`, '/curl-form');
        assert.strictEqual(form.arrived, false, 'nothing was sent');
        assert.strictEqual(form.said.length, 1, JSON.stringify(form.said));
        assert.ok(form.said[0].includes('not supported') && form.said[0].includes('-F'), form.said[0]);
      } finally {
        (vscode.window as { showErrorMessage: unknown }).showErrorMessage = original;
      }
    });
  });

  describe('responses other than 200', () => {
    // The marks carry the whole path on purpose: a bare "404" or "500" matches
    // the duration or the size of an earlier response (the panel is reused),
    // and the test ends up with the wrong document.
    it('P-05 · a 404 is shown, not swallowed', async () => {
      const t = await send(`GET ${BASE}/status/404\n`, '/status/404');
      assert.ok(t.includes('HTTP/1.1 404'), `no 404 in:\n${t.slice(0, 200)}`);
    });

    it('P-05 · a 500 is shown with its body', async () => {
      const t = await send(`GET ${BASE}/status/500\n`, '/status/500');
      assert.ok(t.includes('HTTP/1.1 500'), `no 500 in:\n${t.slice(0, 200)}`);
      assert.ok(t.includes('oops'), 'the error body must be visible');
    });
  });

  describe('redirects and timing', () => {
    it('P-06 · follows a redirect to its destination', async () => {
      const t = await send(`GET ${BASE}/redirige\n`, '/destino');
      assert.ok(t.includes('HTTP/1.1 200'));
      assert.ok(t.includes('/destino'), 'did not reach the destination of the redirect');
    });

    it('P-07 · a slow response arrives in the end', async () => {
      const t = await send(`GET ${BASE}/slow\n`, '/slow', 25);
      assert.ok(t.includes('HTTP/1.1 200'));
    });
  });

  describe('response formats', () => {
    it('P-09 · JSON is formatted to be readable', async () => {
      const t = await send(`GET ${BASE}/json\n`, 'nested');
      assert.ok(/\n\s+"nested"/.test(t), 'the JSON should come out indented');
    });

    it('P-09 · plain text is shown as it is', async () => {
      const t = await send(`GET ${BASE}/text\n`, 'plain text here');
      assert.ok(t.includes('plain text here'));
    });

    it('P-09 · XML is shown', async () => {
      const t = await send(`GET ${BASE}/xml\n`, '<root>');
      assert.ok(t.includes('<child>'), 'the XML should be visible');
    });
  });

  describe('re-sending requests', () => {
    // PR #1432 (fixes issue #682): preparing the request modified the headers
    // of the original object, so a re-send went out with the headers already
    // mangled. Now a copy is used.
    it('P-28 · re-sending a request does not carry mangled headers', async () => {
      const doc = await vscode.workspace.openTextDocument({
        language: 'http',
        content: `POST ${BASE}/reenvio` + BR + 'Content-Type: application/json' + BR + 'X-Test: original' + BR + BR + '{"n":1}' + BR
      });
      await vscode.window.showTextDocument(doc, { preview: false });
      await vscode.commands.executeCommand('rest-client.request');
      await esperar(1500);
      // The same request is sent again: it must arrive identical.
      await vscode.window.showTextDocument(doc, { preview: false });
      await vscode.commands.executeCommand('rest-client.rerun-last-request');

      let text = '';
      for (let i = 0; i < 60 && !text.includes('original'); i++) {
        await esperar(250);
        text = vscode.workspace.textDocuments
          .filter(d => d.uri.toString() !== doc.uri.toString())
          .map(d => d.getText()).find(t => t.includes('/reenvio')) ?? '';
      }
      assert.ok(text.includes('original'), `the re-send lost the header:` + BR + text.slice(0, 250));
      assert.ok(text.includes('HTTP/1.1 200'));
    });
  });

  describe('compatibility', () => {
    it('P-10 · a setting of our own is applied', async () => {
      await setSetting('defaultHeaders', { 'User-Agent': 'rest-client-propio' });
      try {
        const t = await send(`GET ${BASE}/cabeceras` + BR, 'rest-client-propio');
        assert.ok(t.includes('rest-client-propio'), 'the default header was not applied');
      } finally {
        await setSetting('defaultHeaders', undefined);
      }
    });

    it('P-16 · our own setting beats the inherited one', async () => {
      await setSetting('defaultHeaders', { 'User-Agent': 'el-nuevo' });
      try {
        const t = await send(`GET ${BASE}/cabeceras` + BR, 'el-nuevo');
        assert.ok(t.includes('el-nuevo'), 'our own setting must win');
        assert.ok(!t.includes('viene-de-restclient'), 'the inherited one must not slip in');
      } finally {
        await setSetting('defaultHeaders', undefined);
      }
    });
  });
});

describe('Rest Client · resolving localhost', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    await ext!.activate();
    await setSetting('previewResponseInUntitledDocument', true);
  });

  // The test server listens on IPv6 ONLY. Upstream PR #1396 was about this case;
  // it was not taken, because its fix broke `localhost` elsewhere. Nothing in the
  // extension resolves the name: whether the request arrives is up to Node.
  it('P-27 · localhost reaches a server that only listens on IPv6', async function () {
    // #126: Node tries every address of a name since version 20. The VS Code
    // that `engines.vscode` declares carries an older Node, which takes the
    // first one, 127.0.0.1: there this cannot pass, and `[::1]` is the way.
    const triesEveryAddress = (net as { getDefaultAutoSelectFamily?: () => boolean }).getDefaultAutoSelectFamily?.() === true;
    if (!triesEveryAddress) {
      this.skip();
      return;
    }
    const t = await send(`GET ${BASE_LOCALHOST}/por-nombre` + BR, '/por-nombre');
    assert.ok(t.includes('HTTP/1.1 200'), `did not get through by localhost:
${t.slice(0, 200)}`);
  });
});

describe('Rest Client · preview', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    await ext!.activate();
  });

  after(async () => {
    await setSetting('previewResponseInUntitledDocument', true);
  });

  // PR #1440: in Cursor `window.activeTextEditor.viewColumn` can be
  // undefined and the response was not shown. This is the path that failed.
  it('P-26 · shows the response in the panel, not only in a document', async () => {
    await setSetting('previewResponseInUntitledDocument', false);
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `GET ${BASE}/panel` + BR });
    await vscode.window.showTextDocument(doc, { preview: false });
    await vscode.commands.executeCommand('rest-client.request');

    // The response panel is a webview: what is checked is that a new tab shows
    // up without the command having thrown.
    let present = false;
    for (let i = 0; i < 60 && !present; i++) {
      await esperar(250);
      present = vscode.window.tabGroups.all.some(g =>
        g.tabs.some(t => t.input instanceof vscode.TabInputWebview || /Response/i.test(t.label)));
    }
    assert.ok(present, 'the response panel did not show up');
  });

  // #108: the panel looked the header up as `Content-Type`, so a server that
  // sends `content-type` never got HTML Preview and Raw. Those two commands
  // are offered while the context key `isHTMLResponse` is set. No test can
  // read a context key, so this one listens to the panel setting it: the test
  // and the extension share the same `vscode.commands`. If one day they do
  // not, nothing is heard and the test fails; it does not pass in silence.
  it('P-113 · the panel sets isHTMLResponse for an HTML response whose header is content-type in lower case, and not for the next one, which is JSON', async () => {
    await setSetting('previewResponseInUntitledDocument', false);
    // The panel takes the focus, which is the default: the key follows the
    // active panel, and one left in the background says `false` whatever it shows.
    await setSetting('previewResponsePanelTakeFocus', undefined);
    const said: boolean[] = [];
    const original = vscode.commands.executeCommand;
    (vscode.commands as { executeCommand: unknown }).executeCommand = (command: string, ...rest: unknown[]) => {
      if (command === 'setContext' && rest[0] === 'isHTMLResponse') {
        said.push(rest[1] as boolean);
      }
      return original.call(vscode.commands, command, ...rest);
    };
    const panelHasTheFocus = () => {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      return !!tab && (tab.input instanceof vscode.TabInputWebview || /Response/i.test(tab.label));
    };
    /** Sends the request and returns what the panel said from then until it had the focus. */
    const sendAndListen = async (path: string): Promise<boolean[]> => {
      const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `GET ${BASE}${path}` + BR });
      await vscode.window.showTextDocument(doc, { preview: false });
      said.length = 0;
      // Send Request returns once the panel has rendered the response, and
      // rendering is the first time the panel speaks about it.
      await vscode.commands.executeCommand('rest-client.request');
      for (let i = 0; i < 20 && !panelHasTheFocus(); i++) {
        await esperar(250);
      }
      assert.ok(panelHasTheFocus(), `${path}: the response panel did not take the focus`);
      // The answer is already in `said`: rendering gave it, and the test does
      // not depend on this wait. It only gives what the panel says again on
      // taking the focus a chance to be heard, so a wrong word there is caught too.
      await esperar(500);
      return [...said];
    };
    try {
      // The last word counts: a `false` may still come first, from the panel
      // of the test before losing the focus to the .http file.
      const forHtml = await sendAndListen('/html');
      assert.strictEqual(forHtml[forHtml.length - 1], true, `text/html under a content-type header in lower case: the panel said ${JSON.stringify(forHtml)}`);
      // And never `true` for what is not HTML, with the panel showing it and focused.
      const forJson = await sendAndListen('/json');
      assert.deepStrictEqual([...new Set(forJson)], [false], `a JSON response after it: the panel said ${JSON.stringify(forJson)}`);
    } finally {
      (vscode.commands as { executeCommand: unknown }).executeCommand = original;
    }
  });

  // #117: a stream painted in a panel that held another response left the
  // commands of the panel acting on that response: HTML Preview was offered
  // and replaced the stream with the old page, and Copy Response Body copied
  // the old body.
  it('P-117 · while a stream is painted in a panel that held an HTML response, the panel no longer says HTML and Copy Response Body copies nothing of the old response', async function () {
    this.timeout(40000);
    await setSetting('previewResponseInUntitledDocument', false);
    await setSetting('previewResponsePanelTakeFocus', undefined);
    const said: boolean[] = [];
    const original = vscode.commands.executeCommand;
    (vscode.commands as { executeCommand: unknown }).executeCommand = (command: string, ...rest: unknown[]) => {
      if (command === 'setContext' && rest[0] === 'isHTMLResponse') {
        said.push(rest[1] as boolean);
      }
      return original.call(vscode.commands, command, ...rest);
    };
    const open = async (path: string) => {
      const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `GET ${BASE}${path}` + BR });
      await vscode.window.showTextDocument(doc, { preview: false });
    };
    // The command copies to the clipboard: the text that was there comes back at the end.
    const clipboardBefore = await vscode.env.clipboard.readText();
    try {
      await open('/html');
      await vscode.commands.executeCommand('rest-client.request');
      await esperar(1000);
      assert.strictEqual(said[said.length - 1], true, `the HTML response first: the panel said ${JSON.stringify(said)}`);

      await open('/sse?p117');
      said.length = 0;
      await vscode.env.clipboard.writeText('p117-nothing-copied');
      // The stream lasts some 800 ms: Send Request is not awaited, to look in the middle of it.
      const sending = vscode.commands.executeCommand('rest-client.request');
      let streaming = false;
      for (let i = 0; i < 30 && !streaming; i++) {
        await esperar(50);
        streaming = /streaming/.test(vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label).join(' | '));
      }
      assert.ok(streaming, 'the panel did not go into streaming mode');
      await esperar(100);
      const during = [...said];
      await vscode.commands.executeCommand('rest-client.copy-response-body');
      const copied = await vscode.env.clipboard.readText();
      await sending;

      assert.ok(during.length > 0 && !during.includes(true), `during the stream the panel said ${JSON.stringify(during)}`);
      assert.strictEqual(copied, 'p117-nothing-copied', 'nothing of the response that was there before is copied');
      // And once the stream has ended and is rendered whole, the commands are those of this response.
      await esperar(500);
      await vscode.commands.executeCommand('rest-client.copy-response-body');
      const after = await vscode.env.clipboard.readText();
      assert.ok(after.includes('[DONE]') && !after.includes('<html>'), `after the stream, the body copied is the stream's: ${after.slice(0, 120)}`);
      assert.ok(!said.includes(true), `an event stream is never HTML: the panel said ${JSON.stringify(said)}`);
    } finally {
      (vscode.commands as { executeCommand: unknown }).executeCommand = original;
      await vscode.env.clipboard.writeText(clipboardBefore);
    }
  });
});

describe('Rest Client · request variables', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    await ext!.activate();
    await setSetting('previewResponseInUntitledDocument', true);
    // If the response took the focus, the next request would run against the
    // response document instead of the .http.
    await setSetting('previewResponsePanelTakeFocus', false);
  });

  /**
   * Runs two requests from the SAME file: the second uses data from the first.
   * Request variables are file-scoped, so the two have to coexist; what changes
   * between them is where the cursor is.
   */
  async function encadenar(httpText: string, mark: string): Promise<string> {
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: httpText });
    const editor = await vscode.window.showTextDocument(doc, { preview: false });
    const lines = doc.getText().split(String.fromCharCode(10));
    const lineaDe = (needle: string) => {
      const i = lines.findIndex((l) => l.includes(needle));
      if (i < 0) throw new Error(`cannot find the line with "${needle}"`);
      return i;
    };

    // First request: the cursor on its URL line.
    const first = lineaDe('@name');
    editor.selection = new vscode.Selection(first + 1, 0, first + 1, 0);
    await vscode.commands.executeCommand('rest-client.request');

    // Wait for the SPECIFIC response of this first request: the response
    // document is reused and there could be a 200 left by an earlier test.
    // The server marks each response with `x-path`, so wait for the one of
    // THIS request and not for a 200 an earlier test left behind.
    const filePath = '/' + lines[first + 1].split('/').pop()!;
    let ready = false;
    for (let i = 0; i < 60 && !ready; i++) {
      await esperar(250);
      ready = vscode.workspace.textDocuments.some(
        (d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes('HTTP/1.1 200') && d.getText().includes('x-path: ' + filePath),
      );
    }
    assert.ok(ready, 'the first request never got a response');

    // Second: focus goes back to the .http and the cursor onto its line. Keep
    // the editor that showTextDocument RETURNS: the one from above may have
    // stopped being the active one, and `rest-client.request` acts on the
    // active one. With few documents open they coincided; with many, not.
    const editor2 = await vscode.window.showTextDocument(doc, { preview: false });
    const second = lineaDe('{{');
    editor2.selection = new vscode.Selection(second, 0, second, 0);
    await vscode.commands.executeCommand('rest-client.request');

    for (let i = 0; i < 80; i++) {
      await esperar(250);
      const r = vscode.workspace.textDocuments.find(
        (d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes(mark),
      );
      if (r) return r.getText();
    }
    const openDocs = vscode.workspace.textDocuments
      .filter((d) => d.uri.toString() !== doc.uri.toString())
      .map((d) => d.getText().replace(/\s+/g, ' ').slice(0, 200))
      .join('  ||  ');
    throw new Error(`no response with "${mark}". What there is: ${openDocs}`);
  }

  it('P-12 · JSONPath extracts a value from the previous response', async () => {
    const t = await encadenar(
      `# @name primera\nGET ${BASE}/json\n\n###\n\n# segunda\nGET ${BASE}/echo-json?v={{primera.response.body.$.nested.a}}\n`,
      '/echo-json',
    );
    assert.ok(t.includes('/echo-json?v=1'), `the JSONPath did not resolve:\n${t.slice(0, 250)}`);
  });

  it('P-13 · XPath extracts a value from an XML response', async () => {
    const t = await encadenar(
      `# @name uno\nGET ${BASE}/xml\n\n###\n\n# segunda\nGET ${BASE}/echo-xml?v={{uno.response.body.//child/text()}}\n`,
      '/echo-xml',
    );
    assert.ok(t.includes('/echo-xml?v=value'), `the XPath did not resolve:\n${t.slice(0, 250)}`);
  });

  // PR #853: a JSONPath matching several values returned only the first, in
  // silence, which is worse than returning nothing: it looks like it works.
  it('P-29 · a JSONPath with several results returns all of them', async () => {
    const t = await encadenar(
      `# @name uno` + BR + `GET ${BASE}/list` + BR + BR + '###' + BR + BR + `GET ${BASE}/echo-lista?v={{uno.response.body.$.items[*].id}}` + BR,
      '/echo-lista',
    );
    assert.ok(t.includes('7') && t.includes('9'), `both identifiers should be there:` + BR + t.slice(0, 250));
  });

  it('P-14 · a header of the previous response can be read', async () => {
    const t = await encadenar(
      `# @name uno\nGET ${BASE}/json\n\n###\n\n# segunda\nGET ${BASE}/echo-cab?v={{uno.response.headers.content-type}}\n`,
      '/echo-cab',
    );
    assert.ok(t.includes('application/json'), `the header did not resolve:\n${t.slice(0, 250)}`);
  });
});
