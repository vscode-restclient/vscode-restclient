import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const PORT = process.env.RC_TEST_PORT!;
const BASE = `http://[::1]:${PORT}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const setting = (key: string, value: unknown) =>
  vscode.workspace.getConfiguration('rest-client').update(key, value, vscode.ConfigurationTarget.Global);

/** Sends the request of `doc` and returns the response that carries `mark`. */
async function send(doc: vscode.TextDocument, mark: string, seconds = 20): Promise<string> {
  const editor = await vscode.window.showTextDocument(doc, { preview: false });
  editor.selection = new vscode.Selection(0, 0, 0, 0);
  await vscode.commands.executeCommand('rest-client.request');
  for (let i = 0; i < seconds * 4; i++) {
    await wait(250);
    const response = vscode.workspace.textDocuments.find((d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes(mark));
    if (response) {
      return response.getText();
    }
  }
  throw new Error(`no response with "${mark}" in ${seconds} s`);
}

// #155: View Request History opens a request again from what the history
// kept. It kept what was sent, so a GraphQL request came back without its
// X-Request-Type header and without its variables.
describe('Rest Client · a request opened again from the history', () => {
  const home = process.env.VSC_REST_CLIENT_HOME!;
  const historyFile = () => path.join(home, 'history.json');
  const originalShowQuickPick = vscode.window.showQuickPick;
  let offered: string[] = [];

  /** View Request History, taking the first entry, which is the latest. Returns the document it opens. */
  async function reopenLatest(): Promise<vscode.TextDocument> {
    (vscode.window as { showQuickPick: unknown }).showQuickPick = async (items: vscode.QuickPickItem[]) => {
      offered = items.map((each) => each.label);
      return items[0];
    };
    try {
      await vscode.commands.executeCommand('rest-client.history');
    } finally {
      (vscode.window as { showQuickPick: unknown }).showQuickPick = originalShowQuickPick;
    }
    const document = vscode.window.activeTextEditor?.document;
    assert.ok(document && /rest-client-.+\.http$/.test(document.fileName), `the history opened no request: ${document?.fileName}`);
    return document!;
  }

  /** Waits for the history file to hold `mark`: it is written after the response is shown. */
  async function historyWith(mark: string): Promise<void> {
    for (let i = 0; i < 40; i++) {
      if (fs.existsSync(historyFile()) && fs.readFileSync(historyFile(), 'utf8').includes(mark)) {
        return;
      }
      await wait(250);
    }
    throw new Error(`the history never held "${mark}"`);
  }

  before(async () => {
    assert.ok(home, 'the runner sets VSC_REST_CLIENT_HOME');
    await vscode.extensions.getExtension('vscode-restclient.restclient')!.activate();
    await setting('dataLocation', undefined);
    await setting('previewResponseInUntitledDocument', true);
    await setting('previewResponsePanelTakeFocus', false);
  });

  after(async () => {
    (vscode.window as { showQuickPick: unknown }).showQuickPick = originalShowQuickPick;
    await setting('previewResponsePanelTakeFocus', undefined);
  });

  it('P-155 · a GraphQL request keeps its header and its variables, and sends the same thing again', async () => {
    const written = [
      `POST ${BASE}/p155-graphql`,
      'Content-Type: application/json',
      'X-Request-Type: GraphQL',
      'X-Test: p155-first',
      '',
      'query Item($id: ID) { item(id: $id) { name } }',
      '',
      '{ "id": 7 }',
      '',
    ].join('\n');
    const first = await send(await vscode.workspace.openTextDocument({ language: 'http', content: written }), 'p155-first');
    assert.ok(first.includes('\\"variables\\":{\\"id\\":7}'), `the first send was not GraphQL:\n${first.slice(0, 600)}`);
    await historyWith('p155-graphql');

    const reopened = await reopenLatest();
    assert.strictEqual(offered[0], `POST ${BASE}/p155-graphql`, offered.slice(0, 3).join(' | '));
    const text = reopened.getText();
    assert.ok(text.includes('X-Request-Type: GraphQL'), `the header was lost:\n${text}`);
    assert.ok(text.includes('{ "id": 7 }'), `the variables were lost:\n${text}`);

    // The response view reuses its document, so the second send carries a mark of its own.
    const editor = await vscode.window.showTextDocument(reopened, { preview: false });
    const at = text.indexOf('p155-first');
    await editor.edit((edit) => edit.replace(new vscode.Range(reopened.positionAt(at), reopened.positionAt(at + 'p155-first'.length)), 'p155-again'));
    const again = await send(reopened, 'p155-again');
    assert.ok(again.includes('\\"query\\":\\"query Item'), `the query was not wrapped the second time:\n${again.slice(0, 600)}`);
    assert.ok(again.includes('\\"operationName\\":\\"Item\\"'), again.slice(0, 600));
    assert.ok(again.includes('\\"variables\\":{\\"id\\":7}'), `the variables did not arrive the second time:\n${again.slice(0, 600)}`);
  });

  it('P-155 · an entry saved before the written request was kept opens from its method, address, headers and body', async () => {
    const entries = JSON.parse(fs.readFileSync(historyFile(), 'utf8')) as unknown[];
    entries.unshift({
      method: 'post',
      url: `${BASE}/p155-old-entry`,
      headers: { 'Content-Type': 'application/json', 'X-Test': 'p155-old' },
      body: '{ "a": 1 }',
      startTime: Date.now(),
    });
    fs.writeFileSync(historyFile(), JSON.stringify(entries));

    const reopened = await reopenLatest();
    assert.strictEqual(offered[0], `POST ${BASE}/p155-old-entry`);
    const lines = reopened.getText().split(/\r?\n/);
    assert.deepStrictEqual(lines, [`POST ${BASE}/p155-old-entry`, 'Content-Type: application/json', 'X-Test: p155-old', '', '{ "a": 1 }']);

    const sent = await send(reopened, 'p155-old');
    assert.ok(/"path":\s*"\/p155-old-entry"/.test(sent), sent.slice(0, 400));
    assert.ok(sent.includes('{ \\"a\\": 1 }'), `the body did not arrive:\n${sent.slice(0, 600)}`);
  });
});
