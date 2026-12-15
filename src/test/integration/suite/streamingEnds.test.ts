import * as assert from 'assert';
import * as vscode from 'vscode';

const BASE = `http://[::1]:${process.env.RC_TEST_PORT}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const setting = (key: string, value: unknown) =>
  vscode.workspace.getConfiguration('rest-client').update(key, value, vscode.ConfigurationTarget.Global);

/** The tabs of the response panel, by their titles. */
const responseTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs)
  .filter((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('rest-response'))
  .map((t) => t.label);

async function waitFor(what: () => boolean, ms = 6000): Promise<boolean> {
  for (let i = 0; i < ms / 50 && !what(); i++) {
    await wait(50);
  }
  return what();
}

// #130: four ways a stream ended without its panel knowing it. Each test sends
// a stream and looks at the panel the way a user does: its title, and whether
// Send Request ended without an exception.
describe('Rest Client · a stream that does not end by itself', () => {
  const errors: string[] = [];
  const original = vscode.window.showErrorMessage;

  /** Sends `path` from a new document; resolves when Send Request returns. */
  async function send(path: string): Promise<{ done: Promise<unknown> }> {
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content: `GET ${BASE}${path}\n` });
    await vscode.window.showTextDocument(doc, { preview: false });
    errors.length = 0;
    const done = Promise.resolve(vscode.commands.executeCommand('rest-client.request')).then(() => undefined, (e: Error) => e);
    assert.ok(await waitFor(() => responseTabs().some((l) => l.includes('streaming'))), `no streaming panel: ${responseTabs().join(' | ')}`);
    return { done };
  }

  before(async () => {
    await vscode.extensions.getExtension('vscode-restclient.restclient')!.activate();
    await setting('previewResponseInUntitledDocument', false);
    await setting('previewResponsePanelTakeFocus', false);
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage = (message: string, ...rest: unknown[]) => {
      errors.push(message);
      return (original as (...all: unknown[]) => unknown).call(vscode.window, message, ...rest);
    };
  });

  afterEach(async () => {
    // A stream left running by a test that failed would paint on the next one.
    await vscode.commands.executeCommand('rest-client.cancel-request');
    await setting('showResponseInDifferentTab', undefined);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  after(async () => {
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage = original;
    await setting('previewResponseInUntitledDocument', true);
    await setting('previewResponsePanelTakeFocus', undefined);
  });

  it('P-130 · cancelled, the panel stops saying "streaming…" and says it was cancelled', async function () {
    this.timeout(30000);
    const { done } = await send('/sse-forever/p130-cancel');
    await vscode.commands.executeCommand('rest-client.cancel-request');
    assert.strictEqual(await done, undefined, 'Send Request ended in an error');
    assert.ok(await waitFor(() => responseTabs().includes('Response (cancelled)')), responseTabs().join(' | '));
    assert.ok(!responseTabs().some((l) => l.includes('streaming')), responseTabs().join(' | '));
  });

  it('P-130 · broken midway, the panel says it failed, and the error is shown once', async function () {
    this.timeout(30000);
    const { done } = await send('/sse-broken/p130-broken');
    assert.strictEqual(await done, undefined, 'Send Request ended in an error');
    assert.ok(await waitFor(() => responseTabs().includes('Response (failed)')), responseTabs().join(' | '));
    assert.strictEqual(errors.length, 1, JSON.stringify(errors));
  });

  it('P-130 · with showResponseInDifferentTab, the whole response goes in the panel that streamed it: one panel, not two', async function () {
    this.timeout(30000);
    await setting('showResponseInDifferentTab', true);
    const before = responseTabs().length;
    const { done } = await send('/sse/p130-other-tab');
    await done;
    assert.ok(await waitFor(() => !responseTabs().some((l) => l.includes('streaming'))), responseTabs().join(' | '));
    assert.strictEqual(responseTabs().length, before + 1, responseTabs().join(' | '));
    assert.ok(/^Response\(\d+ms\)$/.test(responseTabs()[responseTabs().length - 1]), responseTabs().join(' | '));
  });

  it('P-130 · with showResponseInDifferentTab, a request sent during a stream gets its own panel, and the stream keeps its own', async function () {
    this.timeout(30000);
    await setting('showResponseInDifferentTab', true);
    const { done } = await send('/sse-forever/p130-two');
    const other = await vscode.workspace.openTextDocument({ language: 'http', content: `GET ${BASE}/echo/p130-other\n` });
    await vscode.window.showTextDocument(other, { preview: false });
    await vscode.commands.executeCommand('rest-client.request');
    assert.ok(await waitFor(() => responseTabs().some((l) => /^Response\(\d+ms\)$/.test(l))), responseTabs().join(' | '));
    assert.ok(responseTabs().some((l) => l.includes('streaming')), `the stream lost its panel: ${responseTabs().join(' | ')}`);
    // The other request has ended: Cancel Request reaches the stream, which before could not be cancelled any more.
    await vscode.commands.executeCommand('rest-client.cancel-request');
    assert.strictEqual(await done, undefined);
    assert.ok(await waitFor(() => responseTabs().includes('Response (cancelled)')), responseTabs().join(' | '));
  });

  it('P-130 · a stream cancelled and then rerun is sent again, and can be cancelled again', async function () {
    this.timeout(30000);
    const first = await send('/sse-forever/p130-rerun');
    await vscode.commands.executeCommand('rest-client.cancel-request');
    await first.done;
    assert.ok(await waitFor(() => responseTabs().includes('Response (cancelled)')), responseTabs().join(' | '));
    const again = Promise.resolve(vscode.commands.executeCommand('rest-client.rerun-last-request')).then(() => undefined, (e: Error) => e);
    assert.ok(await waitFor(() => responseTabs().some((l) => l.includes('streaming'))), `not sent again: ${responseTabs().join(' | ')}`);
    await vscode.commands.executeCommand('rest-client.cancel-request');
    assert.strictEqual(await again, undefined);
    assert.ok(await waitFor(() => responseTabs().includes('Response (cancelled)')), responseTabs().join(' | '));
  });

  it('P-130 · the panel closed during the stream, Cancel Request ends it without an exception', async function () {
    this.timeout(30000);
    const { done } = await send('/sse-forever/p130-closed');
    const tab = vscode.window.tabGroups.all.flatMap((g) => g.tabs).find((t) => t.label.includes('streaming'))!;
    await vscode.window.tabGroups.close(tab);
    await wait(200);
    await vscode.commands.executeCommand('rest-client.cancel-request');
    assert.strictEqual(await done, undefined, `Send Request ended in an error: ${await done}`);
    assert.deepStrictEqual(errors, []);
  });
});
