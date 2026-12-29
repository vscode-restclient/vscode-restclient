import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const PORT = process.env.RC_TEST_PORT!;
const BASE = `http://[::1]:${PORT}`;
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BR = String.fromCharCode(10);
const j = (...l: string[]) => l.join(BR);

const setSetting = (key: string, value: unknown) =>
  vscode.workspace.getConfiguration('rest-client').update(key, value, vscode.ConfigurationTarget.Global);

/** The workspace folder of the test: real files go there. */
function folder(): string {
  const c = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  assert.ok(c, 'the test needs an open workspace');
  return c!;
}

function write(name: string, contenido: string): string {
  const filePath = path.join(folder(), name);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contenido);
  return filePath;
}

/**
 * Opens a .http file from disk, puts the cursor on the requested line, sends
 * and waits for the response that carries the mark. The extension reuses the
 * response document, so what is looked for is the mark, not "a new document".
 */
async function sendFile(filePath: string, line: number, mark: string, seconds = 20): Promise<string> {
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(filePath));
  const editor = await vscode.window.showTextDocument(doc, { preview: false });
  const pos = new vscode.Position(line, 0);
  editor.selection = new vscode.Selection(pos, pos);
  await vscode.commands.executeCommand('rest-client.request');

  for (let i = 0; i < seconds * 4; i++) {
    await esperar(250);
    const response = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes(mark),
    );
    if (response) return response.getText();
  }
  const openDocs = vscode.workspace.textDocuments.map((d) => `${d.languageId}:${d.getText().slice(0, 60)}`).join(' | ');
  throw new Error(`no response with "${mark}" in ${seconds} s. Documents: ${openDocs}`);
}

describe('Rest Client · JetBrains format and secrets', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    assert.ok(ext, 'the extension is not loaded');
    await ext!.activate();
    await setSetting('previewResponseInUntitledDocument', true);
    await setSetting('previewResponsePanelTakeFocus', false);
  });

  after(async () => {
    // No environment and no secrets: the other suites must inherit nothing.
    await vscode.commands.executeCommand('rest-client.switch-environment', '');
    await vscode.commands.executeCommand('rest-client.delete-secret', 'API_KEY');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('P-36 · http-client.env.json next to the file: the chosen environment resolves, and the private one wins', async () => {
    write('http-client.env.json', JSON.stringify({ dev: { host: BASE, path: '/public' }, prod: { host: 'http://unused' } }));
    write('http-client.private.env.json', JSON.stringify({ dev: { path: '/private-wins' } }));
    const file = write('entorno.http', j('GET {{host}}{{path}}', ''));

    await vscode.commands.executeCommand('rest-client.switch-environment', 'dev');
    const t = await sendFile(file, 0, '/private-wins');
    assert.ok(t.includes('HTTP/1.1 200'), `no 200 in:\n${t.slice(0, 200)}`);
    assert.ok(/"path":\s*"\/private-wins"/.test(t), 'the private one must win over the public one');
  });

  it('P-37 · import + run #name: the imported request is sent and its response resolves in the importing file', async () => {
    write(path.join('lib', 'auth.http'), j(`@host = ${BASE}`, '', '# @name login', 'GET {{host}}/echo/login', ''));
    const file = write('api.http', j(
      'import ./lib/auth.http',
      '',
      'run #login',
      '',
      '###',
      '',
      'GET {{host}}/echo/facturas?desde={{login.response.body.$.path}}',
      '',
    ));

    const first = await sendFile(file, 2, '"path": "/echo/login"');
    assert.ok(first.includes('HTTP/1.1 200'), 'run #login must send the imported request');

    const second = await sendFile(file, 6, '/echo/facturas?desde=');
    assert.ok(/"path":\s*"\/echo\/facturas\?desde=\/echo\/login"/.test(second), 'the request variable of the imported file must resolve: ' + second.slice(0, 200));
  });

  it('P-38 · $secret: stored with the command, it is substituted; the file does not contain it', async () => {
    await vscode.commands.executeCommand('rest-client.set-secret', 'API_KEY', 'clave-secreta-123');
    const file = write('secreto.http', j(`GET ${BASE}/con-secreto`, 'X-Test: {{$secret API_KEY}}', ''));
    assert.ok(!fs.readFileSync(file, 'utf8').includes('clave-secreta-123'), 'the value is not in the file');
    const t = await sendFile(file, 0, '/con-secreto');
    assert.ok(/"header":\s*"clave-secreta-123"/.test(t), 'the secret must arrive in the header: ' + t.slice(0, 200));
  });

  it('P-39 · JetBrains aliases: $uuid, $isoTimestamp and $random.integer(min,max)', async () => {
    const file = write('alias.http', j(`GET ${BASE}/alias?u={{$uuid}}&t={{$isoTimestamp}}&r={{$random.integer(5,6)}}`, ''));
    const t = await sendFile(file, 0, '/alias?u=');
    const filePath = /"path":\s*"([^"]+)"/.exec(t)?.[1] ?? '';
    assert.ok(/u=[0-9a-f-]{36}&/.test(filePath), `no uuid in ${filePath}`);
    assert.ok(/t=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(filePath), `no ISO date in ${filePath}`);
    assert.ok(/r=5$/.test(filePath), `random.integer(5,6) can only give 5: ${filePath}`);
  });
});

describe('Rest Client · streaming', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    await ext!.activate();
    await setSetting('previewResponseInUntitledDocument', true);
    await setSetting('previewResponsePanelTakeFocus', false);
  });

  after(async () => {
    await setSetting('previewResponseInUntitledDocument', true);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('P-42 · text/event-stream: the panel opens in streaming mode before it ends, and the 3 events arrive at the end', async () => {
    // Panel mode first: a "streaming" tab has to show up BEFORE the last
    // event (the server spaces them 200 ms apart).
    await setSetting('previewResponseInUntitledDocument', false);
    await esperar(300);
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `GET ${BASE}/sse${BR}` });
    await vscode.window.showTextDocument(doc, { preview: false });
    // The command does not resolve until the request ENDS: the polling has to
    // happen while it is in flight, not after.
    const envio = vscode.commands.executeCommand('rest-client.request');
    let vistoStreaming = false;
    let vistoFinal = false;
    const vistas = new Set<string>();
    try {
      for (let i = 0; i < 100 && !vistoFinal; i++) {
        await esperar(50);
        const etiquetas = vscode.window.tabGroups.all.flatMap((g) => g.tabs).map((t) => t.label);
        etiquetas.forEach((l) => vistas.add(l));
        if (etiquetas.some((l) => /streaming/.test(l))) vistoStreaming = true;
        if (vistoStreaming && etiquetas.some((l) => /^Response\(\d+ms\)$/.test(l))) vistoFinal = true;
      }
      assert.ok(vistoStreaming, 'the panel must open in streaming mode with the first event; tabs seen: ' + [...vistas].join(' | '));
      assert.ok(vistoFinal, 'when the stream ends the panel moves to the full response; tabs seen: ' + [...vistas].join(' | '));
    } finally {
      await envio;
      await setSetting('previewResponseInUntitledDocument', true);
    }

    // And in document mode, the final body carries the three events.
    const file = write('sse.http', j(`GET ${BASE}/sse`, ''));
    const t = await sendFile(file, 0, '[DONE]');
    assert.ok(t.includes('content-type: text/event-stream'), 'the header of the stream');
    assert.ok(t.includes('data: {"delta":"Hola"}') && t.includes('data: {"delta":" mundo"}'), 'the three events arrive whole');
  });

  it('P-43 · WEBSOCKET: the server greets, echoes two messages, status 101', async function () {
    // #126: `WEBSOCKET` uses the WebSocket of Node 22, and the VS Code that
    // `engines.vscode` declares carries an older Node. There the request cannot
    // work; what it does instead is the test below.
    if (!(globalThis as { WebSocket?: unknown }).WebSocket) {
      this.skip();
      return;
    }
    const file = write('socket.http', j(
      '# @timeout 800',
      `WEBSOCKET ws://[::1]:${PORT}/socket`,
      'X-Test: ana',
      '',
      '{"a":1}',
      '===',
      'segundo',
      '',
    ));
    const t = await sendFile(file, 1, 'eco: segundo');
    assert.ok(t.includes('HTTP/1.1 101'), `no 101 in ${t.slice(0, 120)}`);
    assert.ok(t.includes('<< hola ana'), 'the server greeting carries the header that was sent');
    assert.ok(t.includes('>> {"a":1}') && t.includes('<< eco: {"a":1}'), 'the first message and its echo');
    assert.ok(t.includes('-- closed after 800 ms'), 'it closes when @timeout is up: ' + t.slice(-80));
  });

  // #126: on a VS Code whose Node is older than 22 there is no WebSocket. The
  // tests share the process of the extension, so taking the global away puts
  // any version in that situation, and the test runs on all of them.
  it('P-126 · WEBSOCKET where the runtime has no WebSocket: the request is refused, and the error says what it needs', async () => {
    const holder = globalThis as { WebSocket?: unknown };
    const had = Object.prototype.hasOwnProperty.call(holder, 'WebSocket');
    const descriptor = Object.getOwnPropertyDescriptor(holder, 'WebSocket');
    const errors: string[] = [];
    const original = vscode.window.showErrorMessage;
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage = (message: string, ...rest: unknown[]) => {
      errors.push(message);
      return (original as (...all: unknown[]) => unknown).call(vscode.window, message, ...rest);
    };
    const file = write('socket-none.http', j(`WEBSOCKET ws://[::1]:${PORT}/socket`, 'X-Test: p126', '', 'hola', ''));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { preview: false });
    try {
      // Away only while the request runs: the rest of VS Code shares the global.
      if (had) {
        delete holder.WebSocket;
      }
      assert.strictEqual(holder.WebSocket, undefined, 'the test could not take the WebSocket global away');
      await vscode.commands.executeCommand('rest-client.request');
      for (let i = 0; i < 40 && errors.length === 0; i++) {
        await esperar(100);
      }
      assert.strictEqual(errors.length, 1, JSON.stringify(errors));
      assert.ok(errors[0].includes('WebSocket needs Node 22 or newer'), errors[0]);
    } finally {
      if (had && descriptor) {
        Object.defineProperty(holder, 'WebSocket', descriptor);
      }
      (vscode.window as { showErrorMessage: unknown }).showErrorMessage = original;
    }
  });
});

describe('Rest Client · tools for agents', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    await ext!.activate();
    await setSetting('previewResponseInUntitledDocument', true);
  });

  after(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('P-44 · the language model tools list the requests and send one by name', async function () {
    const lm = (vscode as unknown as { lm?: { invokeTool?: Function } }).lm;
    if (!lm?.invokeTool) {
      this.skip();
      return;
    }
    const file = write('agente.http', j('# @name saludo', `GET ${BASE}/echo/agente`, 'X-Test: desde-agente', '', '###', '', `GET ${BASE}/otra`, ''));
    assert.ok(fs.existsSync(file));
    const token = new vscode.CancellationTokenSource().token;
    const text = (r: { content: { value?: string }[] }) => r.content.map((p) => p.value ?? '').join('');

    const list = await lm.invokeTool('rest_client_list_requests', { input: { file: 'agente.http' }, toolInvocationToken: undefined }, token);
    const data = JSON.parse(text(list));
    assert.strictEqual(data.requests.length, 2, JSON.stringify(data));
    assert.strictEqual(data.requests[0].name, 'saludo');
    assert.strictEqual(data.requests[0].method, 'GET');
    assert.strictEqual(data.requests[1].name, undefined);

    const envio = await lm.invokeTool('rest_client_send_request', { input: { file: 'agente.http', name: 'saludo' }, toolInvocationToken: undefined }, token);
    const r = JSON.parse(text(envio));
    assert.strictEqual(r.status, 200, JSON.stringify(r).slice(0, 200));
    assert.ok(r.body.includes('desde-agente'), 'the header reached the server: ' + r.body.slice(0, 120));
    assert.ok(typeof r.ms === 'number');

    await assert.rejects(
      () => lm!.invokeTool!('rest_client_list_requests', { input: { file: '../fuera.http' }, toolInvocationToken: undefined }, token),
      /outside the workspace/,
    );
  });

  // #162: the tool resolved the request against the editor in front, not
  // against the file it was asked to send. With the focus on the Output panel
  // the editor in front is that panel, so the variables of the file and the
  // folder of its `< file` were not found. That is where an agent leaves the
  // focus, and it is what made both tools tests of P-99 fail on macOS.
  it('P-162 · the tool sends the file it is given, whatever has the focus', async function () {
    const lm = (vscode as unknown as { lm?: { invokeTool?: Function } }).lm;
    if (!lm?.invokeTool) {
      this.skip();
      return;
    }
    write(path.join('p162', 'p162-payload.txt'), 'p162-from-the-file');
    write(path.join('p162', 'api.http'), j(
      `@p162host = ${BASE}`,
      '',
      '# @name p162send',
      'POST {{p162host}}/echo/p162-tool',
      'Content-Type: text/plain',
      '',
      '< ./p162-payload.txt',
      '',
    ));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('workbench.panel.output.focus');
    for (let i = 0; i < 20 && vscode.window.activeTextEditor?.document.uri.scheme !== 'output'; i++) {
      await esperar(100);
    }
    try {
      assert.strictEqual(vscode.window.activeTextEditor?.document.uri.scheme, 'output', 'the Output panel did not take the focus, so the test would prove nothing');
      const token = new vscode.CancellationTokenSource().token;
      const answer = await lm.invokeTool('rest_client_send_request', { input: { file: 'p162/api.http', name: 'p162send' }, toolInvocationToken: undefined }, token);
      const r = JSON.parse((answer as { content: { value?: string }[] }).content.map((p) => p.value ?? '').join(''));
      assert.strictEqual(r.status, 200, JSON.stringify(r).slice(0, 200));
      assert.ok(/"path":\s*"\/echo\/p162-tool"/.test(r.body), `the file variable did not resolve: ${String(r.body).slice(0, 200)}`);
      assert.ok(String(r.body).includes('p162-from-the-file'), `the body file was not found next to the request: ${String(r.body).slice(0, 300)}`);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closePanel');
    }
  });
});

describe('RestClient · what was ported from rest-client-next', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    await ext!.activate();
    await setSetting('previewResponseInUntitledDocument', true);
  });

  after(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('P-47 · Basic Auth: the password may contain colons and spaces (upstream #1419)', async () => {
    // "admin:it's a total eclipse": it used to be split on every space and
    // every ':', and arrived truncated.
    const key = "it's a total: eclipse";
    const file = write('basic.http', j(`GET ${BASE}/echo/basic`, `Authorization: Basic admin:${key}`, ''));
    const t = await sendFile(file, 0, '/echo/basic');
    const recibida = /"authorization":\s*"Basic ([^"]+)"/.exec(t)?.[1] ?? '';
    assert.ok(recibida, 'no Authorization header arrived: ' + t.slice(0, 200));
    assert.strictEqual(Buffer.from(recibida, 'base64').toString('utf8'), `admin:${key}`);
  });

  it('P-48 · Basic Auth: the space-separated "user password" form still works', async () => {
    const file = write('basic2.http', j(`GET ${BASE}/echo/basic2`, 'Authorization: Basic ana secreta', ''));
    const t = await sendFile(file, 0, '/echo/basic2');
    const recibida = /"authorization":\s*"Basic ([^"]+)"/.exec(t)?.[1] ?? '';
    assert.strictEqual(Buffer.from(recibida, 'base64').toString('utf8'), 'ana:secreta');
  });

  it('P-49 · completion inside {{ }} does not duplicate the braces', async () => {
    const file = write('completar.http', j('@host = http://ejemplo', 'GET {{host}}/x?id={{', ''));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { preview: false });
    const line = 1;
    const posicion = new vscode.Position(line, doc.lineAt(line).text.length);
    const list = (await vscode.commands.executeCommand(
      'vscode.executeCompletionItemProvider', doc.uri, posicion)) as vscode.CompletionList;

    const variables = list.items.filter((i) => typeof i.label === 'string' && (i.label === '$guid' || i.label === 'host'));
    assert.ok(variables.length >= 1, 'no variable proposals: ' + list.items.map((i) => i.label).slice(0, 10).join(', '));
    for (const item of variables) {
      const text = typeof item.insertText === 'string' ? item.insertText : (item.insertText as vscode.SnippetString)?.value ?? '';
      assert.ok(!text.includes('{{'), `"${String(item.label)}" would insert braces again: ${text}`);
      assert.ok(item.range, `"${String(item.label)}" does not replace the gap between the braces`);
    }
  });

  it('P-105 · the comment right above a file variable shows in its hover and its completion', async () => {
    write('descritas-lib.http', j('# Shared by every file', '@tenant = acme', ''));
    const file = write('descritas.http', j(
      'import ./descritas-lib.http',
      '',
      '# Token from the admin console,',
      '// valid 24 hours',
      '@token = abc|def',
      '@port = 8080',
      '',
      'GET http://ejemplo:{{port}}/{{tenant}}?t={{token}}&x={{',
      '',
    ));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { preview: false });
    const line = 7;
    const hoverAt = async (name: string) => {
      const position = new vscode.Position(line, doc.lineAt(line).text.indexOf(`{{${name}}}`) + 2);
      const hovers = (await vscode.commands.executeCommand('vscode.executeHoverProvider', doc.uri, position)) as vscode.Hover[];
      return hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join(' | ');
    };

    const token = await hoverAt('token');
    assert.ok(token.includes('abc|def'), `the value is not the whole line: ${token}`);
    assert.ok(token.includes('Token from the admin console, valid 24 hours'), `no description in the hover: ${token}`);
    assert.ok(!(await hoverAt('port')).includes('Token'), 'the description of @token leaked onto @port');
    assert.ok((await hoverAt('tenant')).includes('Shared by every file'), 'no description for an imported variable');

    const list = (await vscode.commands.executeCommand(
      'vscode.executeCompletionItemProvider', doc.uri, new vscode.Position(line, doc.lineAt(line).text.length))) as vscode.CompletionList;
    const item = list.items.find((i) => i.label === 'token');
    const documentation = typeof item?.documentation === 'string' ? item.documentation : item?.documentation?.value ?? '';
    assert.ok(documentation.includes('Token from the admin console, valid 24 hours'), `no description in the completion: ${documentation}`);
  });

  it('P-127 · every file variable gets its references lens, even past a blank line or an import', async () => {
    // The lens stopped at the first line that was neither a comment nor a
    // definition: a blank line between @aa and @bb left @bb without one.
    write('lentes-lib.http', j('@cc = 3', ''));
    const file = write('lentes.http', j(
      '@aa = 1',
      '',
      '@bb = 2',
      'import ./lentes-lib.http',
      '@dd = 4',
      '',
      'GET http://ejemplo/{{aa}}/{{aa}}/{{bb}}',
      '',
    ));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { preview: false });
    const lenses = ((await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', doc.uri)) ?? [])
      .filter((lens) => /reference/.test(lens.command?.title ?? ''))
      .map((lens) => `${lens.range.start.line}: ${lens.command!.title}`);
    assert.deepStrictEqual(lenses, ['0: 2 references', '2: 1 reference', '4: 0 references']);
  });

  it('P-100 · after {{$faker , every Faker path is proposed, and only those', async () => {
    const file = write('faker-completar.http', j('GET http://ejemplo/x?e={{$faker inter}}', ''));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { preview: false });
    const text = doc.lineAt(0).text;
    const posicion = new vscode.Position(0, text.indexOf('inter') + 'inter'.length);
    const list = (await vscode.commands.executeCommand(
      'vscode.executeCompletionItemProvider', doc.uri, posicion)) as vscode.CompletionList;

    const label = (i: vscode.CompletionItem) => typeof i.label === 'string' ? i.label : i.label.label;
    const labels = list.items.map(label);
    assert.ok(labels.includes('internet.email'), 'internet.email missing: ' + labels.slice(0, 10).join(', '));
    assert.ok(labels.length >= 200, `only ${labels.length} proposals`);
    assert.ok(labels.every((l) => /^\w+\.\w+$/.test(l)), 'something else than Faker paths: ' + labels.filter((l) => !/^\w+\.\w+$/.test(l)).slice(0, 5).join(', '));

    const email = list.items.find((i) => label(i) === 'internet.email')!;
    const range = email.range as vscode.Range;
    assert.strictEqual(doc.getText(range), 'inter', 'the partial path is what gets replaced');
    const docs = (email.documentation as vscode.MarkdownString).value;
    assert.ok(docs.includes('{{$faker internet.email}}'), 'the documentation shows a .http example: ' + docs);

    assert.ok(!labels.includes('image.urlLoremFlickr'), 'a deprecated method is not proposed');
  });

  it('P-100 · choosing $faker opens the list of its paths', async () => {
    const file = write('faker-abrir.http', j('GET http://ejemplo/x?e={{', ''));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { preview: false });
    const list = (await vscode.commands.executeCommand(
      'vscode.executeCompletionItemProvider', doc.uri, new vscode.Position(0, doc.lineAt(0).text.length))) as vscode.CompletionList;
    // System variables are labelled without their `$`.
    const item = list.items.find((i) => i.label === 'faker');
    assert.ok(item, '$faker is proposed: ' + list.items.map((i) => JSON.stringify(i.label)).slice(0, 30).join(', '));
    assert.strictEqual(item!.command?.command, 'editor.action.triggerSuggest');
  });
});

describe('the QUERY method (ported from upstream #1438)', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    await ext!.activate();
    await setSetting('previewResponseInUntitledDocument', true);
  });

  after(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('P-66 · QUERY arrives as QUERY and with its body', async function () {
    this.timeout(60000);
    const file = write('query.http', j(
      `QUERY ${BASE}/buscar`,
      'Content-Type: application/json',
      '',
      '{"filtro":"activo"}',
      '',
    ));
    const t = await sendFile(file, 0, '"/buscar"', 40);
    assert.ok(t.includes('HTTP/1.1 200'), `no 200 in:\n${t.slice(0, 200)}`);
    assert.ok(/"method":\s*"QUERY"/.test(t), 'the server must receive the QUERY method: ' + t.slice(0, 250));
    assert.ok(/"received":\s*"\{\\"filtro\\":\\"activo\\"\}"/.test(t) || t.includes('filtro'), 'the body must travel with the request: ' + t.slice(0, 250));
  });
});

describe('faker in the editor (lazy loading)', () => {
  it('P-64 · {{$faker internet.email}} is resolved on send (the chunk loads on the fly)', async function () {
    this.timeout(60000);
    const file = write('faker.http', j(
      `GET ${BASE}/echo?email={{$faker internet.email}}`,
      'X-Test: faker-mark',
    ));
    const text = await sendFile(file, 0, 'faker-mark', 40);
    const email = /email=([^&"\\]+)/.exec(text)?.[1] ?? '';
    assert.ok(/%40|@/.test(email), `no parece un email: ${email || text.slice(0, 200)}`);
    assert.ok(!email.includes('faker'), 'the variable was left unresolved');
  });

  // #119: the server received the text `[object Object]`.
  it('P-119 · a Faker method that returns an object is sent as JSON, which a JSON body takes as it is', async function () {
    this.timeout(60000);
    const file = write('faker-object.http', j(
      `POST ${BASE}/echo`,
      'Content-Type: application/json',
      'X-Test: faker-object-mark',
      '',
      '{"element": {{$faker science.chemicalElement}}}',
    ));
    const text = await sendFile(file, 0, 'faker-object-mark', 40);
    assert.ok(!text.includes('[object'), text.slice(0, 400));
    // The server echoes the body it received as a JSON string: read twice, it is the body as sent.
    const received = /"received":\s*("(?:[^"\\]|\\.)*")/.exec(text)?.[1];
    assert.ok(received, `no body in the echo: ${text.slice(0, 400)}`);
    const body = JSON.parse(JSON.parse(received));
    assert.deepStrictEqual(Object.keys(body.element).sort(), ['atomicNumber', 'name', 'symbol']);
    assert.strictEqual(typeof body.element.atomicNumber, 'number');
  });
});
