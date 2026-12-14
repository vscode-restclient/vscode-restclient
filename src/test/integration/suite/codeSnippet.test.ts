import * as assert from 'assert';
import * as vscode from 'vscode';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BR = String.fromCharCode(10);

// Copy Request As cURL and Generate Code Snippet failed with "… is not a
// constructor" in every release up to 2.4.0: httpsnippet 3 exports a class by
// name, and the code still called the module itself. No test ran either
// command, only that they were registered. These run both, as a user does.
describe('Rest Client · a request as code', () => {
  let clipboardBefore = '';
  const errors: string[] = [];
  const originalShowErrorMessage = vscode.window.showErrorMessage;

  async function open(...lines: string[]): Promise<void> {
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: lines.join(BR) + BR });
    await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
    errors.length = 0;
  }

  /** Copy Request As cURL on these lines. One line, whatever the system: on Windows the command is written without line breaks. */
  async function asCurl(...lines: string[]): Promise<string> {
    await open(...lines);
    await vscode.env.clipboard.writeText('p139-before');
    await vscode.commands.executeCommand('rest-client.copy-request-as-curl');
    assert.deepStrictEqual(errors, []);
    return (await vscode.env.clipboard.readText()).replace(/ \\\r?\n\s*/g, ' ');
  }

  const snippetTab = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs)
    .find((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('rest-code-snippet'));

  /** Generate Code Snippet, typing the language and then the library, each accepted with Enter. */
  async function generate(language: string, library: string): Promise<void> {
    const created = vscode.window.createQuickPick;
    let pick: vscode.QuickPick<vscode.QuickPickItem> | undefined;
    (vscode.window as { createQuickPick: unknown }).createQuickPick = () => {
      const made = created.call(vscode.window);
      // The list closes when the window loses the focus, which on a test machine means nothing.
      made.ignoreFocusOut = true;
      pick = made;
      return pick;
    };
    try {
      await vscode.commands.executeCommand('rest-client.generate-codesnippet');
    } finally {
      (vscode.window as { createQuickPick: unknown }).createQuickPick = created;
    }
    assert.ok(pick, 'the list of languages was not shown');
    for (const [step, label] of [[1, language], [2, library]] as const) {
      for (let i = 0; i < 40 && pick.step !== step; i++) {
        await wait(100);
      }
      assert.strictEqual(pick.step, step);
      const item = pick.items.find((each) => each.label === label);
      assert.ok(item, `${label} is not in the list: ${pick.items.map((each) => each.label).join(', ')}`);
      pick.activeItems = [item];
      await wait(300);
      await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    }
  }

  before(async () => {
    await vscode.extensions.getExtension('vscode-restclient.restclient')!.activate();
    clipboardBefore = await vscode.env.clipboard.readText();
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage = (message: string, ...rest: unknown[]) => {
      errors.push(message);
      return (originalShowErrorMessage as (...all: unknown[]) => unknown).call(vscode.window, message, ...rest);
    };
  });

  after(async () => {
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage = originalShowErrorMessage;
    await vscode.env.clipboard.writeText(clipboardBefore);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  it('P-139 · Copy Request As cURL: method, address, headers and a JSON body with a quote in it', async () => {
    const copied = await asCurl('POST https://example.com/items?a=1&b=2', 'Content-Type: application/json', 'User-Agent: p139-agent', 'X-Test: p139', '', '{"name": "it\'s"}');
    assert.strictEqual(copied, `curl --request POST --url 'https://example.com/items?a=1&b=2' --header 'User-Agent: p139-agent' --header 'Content-Type: application/json' --header 'X-Test: p139' --data-raw '{"name": "it'\\''s"}'`);
  });

  it('P-139 · Copy Request As cURL: a GET has no body, and an address without scheme stays without it', async () => {
    const copied = await asCurl('GET localhost:3000/a?b=1');
    assert.ok(copied.startsWith('curl --request GET --url '), copied);
    assert.ok(copied.includes('localhost:3000/a?b=1') && !copied.includes('http://'), copied);
    assert.ok(!copied.includes('--data'), copied);
  });

  it('P-139 · Copy Request As cURL: brackets in the query, as PHP and Rails write them, and those of an IPv6 host left alone', async () => {
    const copied = await asCurl('GET https://example.com/a?ids[]=1&f[b]=2');
    assert.ok(copied.includes("'https://example.com/a?ids%5B%5D=1&f%5Bb%5D=2'"), copied);
    const ipv6 = await asCurl('GET http://[::1]:3000/a[1]?ids[]=1');
    assert.ok(ipv6.includes("'http://[::1]:3000/a%5B1%5D?ids%5B%5D=1'"), ipv6);
  });

  it('P-139 · a request the library refuses gives an error, in both commands, and the clipboard stays as it was', async () => {
    for (const command of ['rest-client.copy-request-as-curl', 'rest-client.generate-codesnippet']) {
      await open('GET http://[::1/a');
      await vscode.env.clipboard.writeText('p139-before');
      await vscode.commands.executeCommand(command);
      assert.strictEqual(errors.length, 1, `${command}: ${JSON.stringify(errors)}`);
      assert.ok(errors[0].startsWith('The code snippet could not be generated: '), errors[0]);
      assert.strictEqual(await vscode.env.clipboard.readText(), 'p139-before');
    }
  });

  it('P-139 · Generate Code Snippet: an address without scheme is written with http, so that the host is the host', async function () {
    this.timeout(60000);
    await open('GET localhost:3000/p139-host');
    await generate('Python', 'Requests');
    let code = '';
    for (let i = 0; i < 40 && !code.includes('p139-host'); i++) {
      await wait(250);
      await vscode.commands.executeCommand('rest-client.copy-codesnippet');
      code = await vscode.env.clipboard.readText();
    }
    assert.ok(code.includes('"http://localhost:3000/p139-host"'), code);
  });

  it('P-139 · Generate Code Snippet: language, then library, and the panel carries the code, which can be copied', async function () {
    this.timeout(60000);
    await open('GET https://example.com/p139-snippet', 'X-Test: p139');
    await generate('Python', 'Requests');
    for (let i = 0; i < 40 && !snippetTab(); i++) {
      await wait(250);
    }
    assert.ok(snippetTab(), `no panel with the snippet; errors: ${JSON.stringify(errors)}`);
    assert.strictEqual(snippetTab()!.label, 'Python-Requests');
    await vscode.env.clipboard.writeText('p139-before');
    await vscode.commands.executeCommand('rest-client.copy-codesnippet');
    const code = await vscode.env.clipboard.readText();
    assert.ok(code.includes('import requests') && code.includes('url = "https://example.com/p139-snippet"') && code.includes('p139'), code);
    assert.deepStrictEqual(errors, []);
  });

  it('P-139 · Generate Code Snippet: a library that fails on the request says so, instead of failing without a word', async function () {
    this.timeout(60000);
    // PowerShell wants the Content-Type of a body, and this request gives none.
    await open('POST https://example.com/p139-no-type', '', 'hi');
    await generate('Powershell', 'Invoke-WebRequest');
    for (let i = 0; i < 40 && errors.length === 0; i++) {
      await wait(100);
    }
    assert.strictEqual(errors.length, 1, JSON.stringify(errors));
    assert.ok(errors[0].startsWith('The code snippet could not be generated: '), errors[0]);
  });
});
