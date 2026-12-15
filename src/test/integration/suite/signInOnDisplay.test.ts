import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// #123: hovering over a variable whose value takes a sign-in, or opening the
// completion inside `{{ }}`, opened the browser for a sign-in nobody asked for,
// and the token then replaced the clipboard. Here the browser is a function
// that counts how many times it is asked for, and the provider is nowhere: no
// sign-in ever completes, so a count of 0 is the whole proof.
describe('Rest Client · showing a variable does not sign in', () => {
  const originalOpenExternal = vscode.env.openExternal;
  let opened = 0;
  let clipboardBefore = '';
  let folder = '';

  /** A file with the token in a file variable, used in a request; the provider is nowhere, which does not matter as long as nobody signs in. */
  async function open(name: string): Promise<vscode.TextDocument> {
    const file = path.join(folder, `${name}.http`);
    fs.writeFileSync(file, [
      `@p123token = {{$oidcAccessToken clientId:p123 authorizeEndpoint:http://127.0.0.1:9/authorize tokenEndpoint:http://127.0.0.1:9/token}}`,
      '@p123host = http://127.0.0.1:9',
      '',
      'GET {{p123host}}/items',
      'Authorization: Bearer {{p123token}}',
      '',
    ].join('\n'));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { preview: false });
    opened = 0;
    return doc;
  }

  const at = (doc: vscode.TextDocument, text: string, plus = 2) => doc.positionAt(doc.getText().indexOf(text) + plus);
  const hoverText = (hovers: vscode.Hover[]) => hovers.flatMap((h) => h.contents).map((c) => (typeof c === 'string' ? c : (c as vscode.MarkdownString).value)).join('\n');

  before(async () => {
    await vscode.extensions.getExtension('vscode-restclient.restclient')!.activate();
    folder = path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, 'p123');
    fs.mkdirSync(folder, { recursive: true });
    clipboardBefore = await vscode.env.clipboard.readText();
    process.env.RC_TEST_OIDC_WAIT_MS = '1500';
    (vscode.env as { openExternal: unknown }).openExternal = async () => {
      opened++;
      return true;
    };
  });

  after(async () => {
    (vscode.env as { openExternal: unknown }).openExternal = originalOpenExternal;
    delete process.env.RC_TEST_OIDC_WAIT_MS;
    await vscode.env.clipboard.writeText(clipboardBefore);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('P-123 · hovering where the variable is used shows what it is, and opens no sign-in', async function () {
    this.timeout(30000);
    const doc = await open('hover');
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', doc.uri, at(doc, '{{p123token}}', 4));
    assert.strictEqual(opened, 0, 'a sign-in was opened');
    const text = hoverText(hovers);
    assert.ok(text.includes('$oidcAccessToken') && text.includes('The token is obtained by signing in when the request is sent.'), text);
  });

  it('P-123 · the completion inside {{ }} lists the variable, and opens no sign-in', async function () {
    this.timeout(30000);
    const doc = await open('completion');
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', doc.uri, at(doc, '{{p123host}}', 2));
    assert.strictEqual(opened, 0, 'a sign-in was opened');
    const item = list.items.find((i) => (typeof i.label === 'string' ? i.label : i.label.label) === 'p123token');
    assert.ok(item, list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label)).join(', '));
    const documentation = typeof item!.documentation === 'string' ? item!.documentation : item!.documentation?.value ?? '';
    assert.ok(documentation.includes('The token is obtained by signing in when the request is sent.'), documentation);
  });

  it('P-123 · another variable of the file shows its value, as before', async () => {
    const doc = await open('other');
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', doc.uri, at(doc, '{{p123host}}', 4));
    assert.ok(hoverText(hovers).includes('http://127.0.0.1:9'), hoverText(hovers));
    assert.strictEqual(opened, 0);
  });

  it('P-123 · the outline of the file opens no sign-in', async function () {
    this.timeout(30000);
    const doc = await open('outline');
    const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeDocumentSymbolProvider', doc.uri);
    assert.ok(symbols.some((symbol) => symbol.name.includes('/items')), symbols.map((symbol) => symbol.name).join(' | '));
    assert.strictEqual(opened, 0, 'a sign-in was opened');
  });

  it('P-123 · the outline of a request whose address carries the token opens no sign-in either', async function () {
    this.timeout(30000);
    const file = path.join(folder, 'in-address.http');
    fs.writeFileSync(file, [
      '@p123token = {{$oidcAccessToken clientId:p123 authorizeEndpoint:http://127.0.0.1:9/authorize tokenEndpoint:http://127.0.0.1:9/token}}',
      '',
      'GET http://127.0.0.1:9/items?t={{p123token}}',
      '',
    ].join('\n'));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    opened = 0;
    const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeDocumentSymbolProvider', doc.uri);
    assert.ok(symbols.some((symbol) => symbol.name.includes('/items')), symbols.map((symbol) => symbol.name).join(' | '));
    assert.strictEqual(opened, 0, 'a sign-in was opened');
  });

  it('P-123 · a secret is not asked for, nor shown, by the hover: it stays as written', async () => {
    const file = path.join(folder, 'secret.http');
    fs.writeFileSync(file, ['@p123pw = {{$secret P123_NOT_STORED}}', '', 'GET http://127.0.0.1:9/a?pw={{p123pw}}', ''].join('\n'));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const asked = vscode.window.showInputBox;
    let questions = 0;
    (vscode.window as { showInputBox: unknown }).showInputBox = async () => {
      questions++;
      return undefined;
    };
    try {
      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', doc.uri, at(doc, '{{p123pw}}', 4));
      assert.ok(hoverText(hovers).includes('{{$secret P123_NOT_STORED}}'), hoverText(hovers));
      assert.strictEqual(questions, 0, 'the secret was asked for');
    } finally {
      (vscode.window as { showInputBox: unknown }).showInputBox = asked;
    }
  });

  it('P-123 · a variable that names another one holding the token says so too', async () => {
    const file = path.join(folder, 'through.http');
    fs.writeFileSync(file, [
      '@p123token = {{$oidcAccessToken clientId:p123 authorizeEndpoint:http://127.0.0.1:9/authorize tokenEndpoint:http://127.0.0.1:9/token}}',
      '@p123auth = Bearer {{p123token}}',
      '',
      'GET http://127.0.0.1:9/a',
      'Authorization: {{p123auth}}',
      '',
    ].join('\n'));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    opened = 0;
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', doc.uri, at(doc, '{{p123auth}}', 4));
    assert.ok(hoverText(hovers).includes('The token is obtained by signing in when the request is sent.'), hoverText(hovers));
    assert.strictEqual(opened, 0);
  });

  it('P-123 · a request of the file that does not use the token is sent without a sign-in', async function () {
    this.timeout(30000);
    const file = path.join(folder, 'other-request.http');
    fs.writeFileSync(file, [
      '@p123token = {{$oidcAccessToken clientId:p123 authorizeEndpoint:http://127.0.0.1:9/authorize tokenEndpoint:http://127.0.0.1:9/token}}',
      `@p123base = http://[::1]:${process.env.RC_TEST_PORT}`,
      '',
      'GET {{p123base}}/echo/p123-no-token',
      '',
    ].join('\n'));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc, { preview: false });
    await vscode.workspace.getConfiguration('rest-client').update('previewResponseInUntitledDocument', true, vscode.ConfigurationTarget.Global);
    opened = 0;
    await vscode.commands.executeCommand('rest-client.request');
    let response: string | undefined;
    for (let i = 0; i < 40 && !response; i++) {
      await wait(250);
      response = vscode.workspace.textDocuments.find((d) => d.uri.fsPath !== file && d.getText().includes('p123-no-token'))?.getText();
    }
    assert.ok(response, 'no response');
    assert.strictEqual(opened, 0, 'a sign-in was opened for a token the request does not use');
  });

  it('P-123 · and the request still signs in when it is sent', async function () {
    this.timeout(30000);
    await open('send');
    const sent = Promise.resolve(vscode.commands.executeCommand('rest-client.request')).then(() => undefined, (e: Error) => e);
    const failure = await sent;
    assert.strictEqual(opened, 1, 'the browser was opened for the sign-in');
    // Nobody comes back here: the sign-in ends by its limit.
    assert.ok(failure && failure.message.includes('was not completed'), failure?.message);
  });
});
