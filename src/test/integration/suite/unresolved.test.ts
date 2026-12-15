import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const PORT = process.env.RC_TEST_PORT!;
const BASE = `http://[::1]:${PORT}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Opens a .http, sends it and returns the response text, or `undefined` if none shows up in the time given. */
async function trySend(httpText: string, mark: string, seconds: number): Promise<string | undefined> {
  const doc = await vscode.workspace.openTextDocument({ language: 'http', content: httpText });
  await vscode.window.showTextDocument(doc, { preview: false });
  await vscode.commands.executeCommand('rest-client.request');
  for (let i = 0; i < seconds * 4; i++) {
    await wait(250);
    const response = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() !== doc.uri.toString() && d.getText().includes(mark),
    );
    if (response) {
      return response.getText();
    }
  }
  return undefined;
}

// P-96: a `{{variable}}` nobody defined used to go on the wire as text. Now
// the editor refuses to send and names it; `# @allow-unresolved` keeps the old
// behaviour for a body that is meant to carry `{{…}}` (a template, say).
describe('Rest Client · unresolved variables', () => {
  before(async () => {
    const ext = vscode.extensions.getExtension('vscode-restclient.restclient');
    assert.ok(ext, 'the extension is not loaded');
    await ext!.activate();
    await vscode.workspace.getConfiguration('rest-client').update('previewResponseInUntitledDocument', true, vscode.ConfigurationTarget.Global);
  });

  it('P-96 · a request with an undefined variable is not sent', async function () {
    this.timeout(30000);
    // The mark is in the path the server echoes back; a response with it means the request went out.
    const t = await trySend(`GET ${BASE}/echo/p96-refused/{{nobodyDefinedThis}}\n`, 'p96-refused', 5);
    assert.strictEqual(t, undefined, `the request was sent:\n${(t ?? '').slice(0, 200)}`);
  });

  it('P-96 · with "# @allow-unresolved" the text goes as it is', async function () {
    this.timeout(30000);
    const t = await trySend(`# @allow-unresolved\nGET ${BASE}/echo/p96-allowed/{{nobodyDefinedThis}}\n`, 'p96-allowed', 20);
    assert.ok(t, 'no response');
    assert.ok(t!.includes('HTTP/1.1 200'), `no 200 in:\n${t!.slice(0, 200)}`);
    // The braces travel percent-encoded; the server echoes the path it got.
    assert.ok(/\{\{nobodyDefinedThis\}\}|%7B%7BnobodyDefinedThis%7D%7D/.test(t!), 'the server did not see the literal {{…}}');
  });

  // #140: the content of a `<@ file` is read when the request is parsed, after
  // the check above, and what it left went out as `{{name}}` with no word.
  describe('in a body file given with <@', () => {
    const errors: string[] = [];
    const original = vscode.window.showErrorMessage;
    let folder = '';

    /** The request in a .http file of the workspace, next to its body file. */
    async function sendFile(lines: string[], mark: string, seconds: number): Promise<string | undefined> {
      const file = path.join(folder, `${mark}.http`);
      fs.writeFileSync(file, lines.join('\n') + '\n');
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)), { preview: false });
      errors.length = 0;
      await vscode.commands.executeCommand('rest-client.request');
      for (let i = 0; i < seconds * 4; i++) {
        await wait(250);
        const response = vscode.workspace.textDocuments.find((d) => d.uri.fsPath !== file && d.getText().includes(mark));
        if (response) {
          return response.getText();
        }
      }
      return undefined;
    }

    before(() => {
      folder = path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, 'p140');
      fs.mkdirSync(folder, { recursive: true });
      (vscode.window as { showErrorMessage: unknown }).showErrorMessage = (message: string, ...rest: unknown[]) => {
        errors.push(message);
        return (original as (...all: unknown[]) => unknown).call(vscode.window, message, ...rest);
      };
    });

    after(() => {
      (vscode.window as { showErrorMessage: unknown }).showErrorMessage = original;
    });

    it('P-140 · a variable left in the file stops the request, and the message names it and the file', async function () {
      this.timeout(30000);
      fs.writeFileSync(path.join(folder, 'body.json'), '{"who":"{{p140who}}","left":"{{p140nobody}}"}');
      const t = await sendFile(['@p140who = ana', '', `POST ${BASE}/echo/p140-refused`, 'Content-Type: application/json', '', '<@ ./body.json'], 'p140-refused', 4);
      assert.strictEqual(t, undefined, `the request was sent:\n${(t ?? '').slice(0, 300)}`);
      assert.strictEqual(errors.length, 1, JSON.stringify(errors));
      assert.ok(errors[0].startsWith('Not sent, unresolved in ./body.json: p140nobody (not defined). '), errors[0]);
      assert.ok(errors[0].includes('write "<" instead of "<@"'), errors[0]);
      assert.ok(!errors[0].includes('p140who'), 'a variable that resolved is not named');
    });

    it('P-140 · the answer to a # @prompt and the id of a {{$guid}} are the same in the file as in the request', async function () {
      this.timeout(60000);
      fs.writeFileSync(path.join(folder, 'body.json'), '{"who":"{{p140asked}}","id":"{{p140id}}"}');
      const input = vscode.window.showInputBox;
      (vscode.window as { showInputBox: unknown }).showInputBox = async () => 'p140-answer';
      try {
        const sent = await sendFile(['@p140id = {{$guid}}', '', '# @prompt p140asked', `POST ${BASE}/echo/p140-prompt/{{p140id}}`, 'Content-Type: application/json', '', '<@ ./body.json'], 'p140-prompt', 20);
        assert.ok(sent, `no response; ${JSON.stringify(errors)}`);
        const id = /p140-prompt\/([0-9a-f-]{36})/.exec(sent!)?.[1];
        assert.ok(id, sent!.slice(0, 300));
        assert.ok(sent!.includes(`{\\"who\\":\\"p140-answer\\",\\"id\\":\\"${id}\\"}`), sent!.slice(0, 400));
      } finally {
        (vscode.window as { showInputBox: unknown }).showInputBox = input;
      }
    });

    it('P-140 · with everything defined the file goes with its values, and with # @allow-unresolved as it is', async function () {
      this.timeout(60000);
      fs.writeFileSync(path.join(folder, 'body.json'), '{"who":"{{p140who}}"}');
      const sent = await sendFile(['@p140who = ana', '', `POST ${BASE}/echo/p140-sent`, 'Content-Type: application/json', '', '<@ ./body.json'], 'p140-sent', 20);
      assert.ok(sent && sent.includes('{\\"who\\":\\"ana\\"}'), (sent ?? `no response; ${JSON.stringify(errors)}`).slice(0, 300));

      fs.writeFileSync(path.join(folder, 'body.json'), '{"left":"{{p140nobody}}"}');
      const asIs = await sendFile(['# @allow-unresolved', `POST ${BASE}/echo/p140-as-is`, 'Content-Type: application/json', '', '<@ ./body.json'], 'p140-as-is', 20);
      assert.ok(asIs && asIs.includes('{{p140nobody}}'), (asIs ?? `no response; ${JSON.stringify(errors)}`).slice(0, 300));
      assert.deepStrictEqual(errors, []);
    });
  });
});
