import * as assert from 'assert';
import * as vscode from 'vscode';

const PORT = process.env.RC_TEST_PORT!;
const BASE = `http://[::1]:${PORT}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const setting = (key: string, value: unknown) =>
  vscode.workspace.getConfiguration('rest-client').update(key, value, vscode.ConfigurationTarget.Global);

/** The completion items at the end of `line`. */
async function completionsAt(doc: vscode.TextDocument, line: number): Promise<vscode.CompletionItem[]> {
  const position = new vscode.Position(line, doc.lineAt(line).text.length);
  const list = (await vscode.commands.executeCommand(
    'vscode.executeCompletionItemProvider', doc.uri, position)) as vscode.CompletionList;
  return list.items;
}

const label = (i: vscode.CompletionItem) => (typeof i.label === 'string' ? i.label : i.label.label);
const inserted = (i: vscode.CompletionItem) =>
  typeof i.insertText === 'string' ? i.insertText : i.insertText?.value ?? label(i);
const rangeStart = (i: vscode.CompletionItem) =>
  i.range instanceof vscode.Range ? i.range.start : (i.range as { replacing: vscode.Range } | undefined)?.replacing.start;

// P-106 and P-108, in the editor: the provider is registered for .http files,
// proposes the directives the extension reads, and, once a named request has
// been sent, the headers and JSON paths of its response for `# @set`.
describe('Rest Client · completion of # @ directives', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    assert.ok(ext, 'the extension is not loaded');
    await ext!.activate();
    await setting('previewResponseInUntitledDocument', true);
    await setting('previewResponsePanelTakeFocus', false);
  });

  after(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('P-106 · # @ proposes the directives the extension reads, and replaces only what follows @', async () => {
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `# @no-\nGET ${BASE}/echo/p106\n` });
    await vscode.window.showTextDocument(doc, { preview: false });
    const items = (await completionsAt(doc, 0)).filter((i) => label(i).startsWith('@'));
    assert.deepStrictEqual(items.map(label).sort(), ['@no-cookie-jar', '@no-redirect'], 'proposed: ' + items.map(label).join(', '));
    for (const item of items) {
      assert.ok(!inserted(item).startsWith('@'), `"${label(item)}" would write the @ twice`);
      assert.strictEqual(rangeStart(item)?.character, '# @'.length, `"${label(item)}" does not replace what follows @`);
    }
  });

  it('P-106 · after # @, no proposal writes the # @ again (the old "note" snippet did: # @# @note)', async () => {
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `# @no\nGET ${BASE}/echo/p106b\n` });
    await vscode.window.showTextDocument(doc, { preview: false });
    const items = await completionsAt(doc, 0);
    assert.ok(items.some((i) => label(i) === '@note'), 'the directive @note is not proposed');
    const twice = items.filter((i) => /^[ \t]*(#|\/\/)/.test(inserted(i)));
    assert.deepStrictEqual(twice.map(label), [], 'these would write the comment twice');
  });

  it('P-108 · once the named request is sent, # @set proposes the headers and the JSON paths of its response', async function () {
    this.timeout(60000);
    const doc = await vscode.workspace.openTextDocument({
      language: 'http',
      content: `# @name p108login\nGET ${BASE}/echo/p108-login\nX-Test: p108\n`,
    });
    await vscode.window.showTextDocument(doc, { preview: false });
    await vscode.commands.executeCommand('rest-client.request');
    for (let i = 0; i < 80 && !vscode.workspace.textDocuments.some((d) => d !== doc && d.getText().includes('p108-login')); i++) {
      await wait(250);
    }

    const editor = await vscode.window.showTextDocument(doc, { preview: false });
    await editor.edit((e) => e.insert(new vscode.Position(1, 0), '# @set p108 = response.headers.\n'));
    // `date` is not one of the common headers proposed with no cached response:
    // only the response of p108login can bring it. The cache keeps the case the
    // server sent (`Date` from Node), and the reader of # @set ignores it.
    const headers = (await completionsAt(doc, 1)).map(inserted);
    assert.ok(headers.some((h) => h.toLowerCase() === 'response.headers.date'), 'headers proposed: ' + headers.slice(0, 10).join(', '));

    await editor.edit((e) => e.replace(doc.lineAt(1).range, '# @set p108 = response.body.$.'));
    const paths = (await completionsAt(doc, 1)).map(inserted);
    for (const key of ['path', 'header', 'received']) {
      assert.ok(paths.includes(`response.body.$.${key}`), `$.${key} is not proposed: ` + paths.slice(0, 10).join(', '));
    }
  });
});
