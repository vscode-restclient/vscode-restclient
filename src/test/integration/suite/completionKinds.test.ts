import * as assert from 'assert';
import * as vscode from 'vscode';

const label = (i: vscode.CompletionItem) => (typeof i.label === 'string' ? i.label : i.label.label);

// #95: the kind was chosen with `type in [ … ]`, which looks at the indexes of
// the array and not at its values: methods, headers and MIME types came out as
// variables, and variables as fields. The kind is the icon of the list, and what
// `editor.suggest.showVariables` and the like filter by.
describe('Rest Client · kinds of the completion items', () => {
  const { Method, Property, Field, Variable } = vscode.CompletionItemKind;
  const settings = () => vscode.workspace.getConfiguration('rest-client');
  let environmentsBefore: unknown;

  before(async () => {
    await vscode.extensions.getExtension('vscode-restclient.restclient')!.activate();
    environmentsBefore = settings().inspect('environmentVariables')?.globalValue;
    await settings().update('environmentVariables', { $shared: { p156env: '1' } }, vscode.ConfigurationTarget.Global);
  });

  after(async () => {
    await settings().update('environmentVariables', environmentsBefore, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  /** The items of the general list (its details all start with `HTTP `) where `|` is in `content`. */
  async function completionsAt(content: string): Promise<vscode.CompletionItem[]> {
    const cursor = content.indexOf('|');
    const doc = await vscode.workspace.openTextDocument({
      language: 'http', content: content.slice(0, cursor) + content.slice(cursor + 1),
    });
    const editor = await vscode.window.showTextDocument(doc, { preview: false });
    const position = doc.positionAt(cursor);
    // The variables of `# @prompt` are those of the request the cursor is in.
    editor.selection = new vscode.Selection(position, position);
    const list = await vscode.commands.executeCommand<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider', doc.uri, position);
    return list.items.filter((i) => i.detail?.startsWith('HTTP '));
  }

  function assertKind(items: vscode.CompletionItem[], type: string, name: string, kind: vscode.CompletionItemKind) {
    const item = items.find((i) => i.detail === `HTTP ${type}` && label(i) === name);
    assert.ok(item, `${name} (${type}) is not proposed: ` + items.map((i) => `${label(i)} (${i.detail})`).join(', '));
    assert.strictEqual(vscode.CompletionItemKind[item!.kind!], vscode.CompletionItemKind[kind], `kind of ${name}`);
  }

  it('P-156 · a method is proposed as a method, and a header as a property', async () => {
    const items = await completionsAt('|\n');
    assertKind(items, 'Method', 'GET', Method);
    assertKind(items, 'Header', 'Accept', Property);
  });

  it('P-156 · a MIME type is proposed as a field', async () => {
    const items = await completionsAt('GET http://127.0.0.1:9/p156\nAccept: |\n');
    assertKind(items, 'MIME', 'application/json', Field);
  });

  it('P-156 · every variable is proposed as a variable: system, environment, file, request and prompt', async () => {
    const items = await completionsAt([
      '@p156file = 1',
      '',
      '# @name p156request',
      '# @prompt p156prompt',
      'GET http://127.0.0.1:9/p156?a={{|}}',
      '',
    ].join('\n'));
    assertKind(items, 'SystemVariable', 'timestamp', Variable);
    assertKind(items, 'EnvironmentCustomVariable', 'p156env', Variable);
    assertKind(items, 'FileCustomVariable', 'p156file', Variable);
    assertKind(items, 'RequestCustomVariable', 'p156request', Variable);
    assertKind(items, 'PromptVariable', 'p156prompt', Variable);
  });
});
