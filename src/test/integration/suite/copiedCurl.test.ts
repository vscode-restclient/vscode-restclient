import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import * as vscode from 'vscode';

const BR = String.fromCharCode(10);
const LOOPBACK = '127.0.0.1';

/** A request as the server got it. */
interface Received {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/** What each client adds by itself, and is not part of what the .http file says. */
const OF_THE_CLIENT = ['host', 'connection', 'transfer-encoding', 'accept', 'accept-encoding', 'user-agent', 'expect'];

function comparable(request: Received) {
  const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !OF_THE_CLIENT.includes(name)).sort());
  return { method: request.method, url: request.url, headers, body: request.body.toString('latin1') };
}

/** A POSIX shell with curl: the system's, or the one that comes with Git on Windows, where `bash` alone may be the one of WSL. */
function shell(): string {
  const git = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe');
  return process.platform === 'win32' && fs.existsSync(git) ? git : 'bash';
}

/** Not `spawnSync`: the server that has to answer lives in this very process. */
function inShell(command: string): Promise<{ status: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const run = cp.spawn(shell(), ['-s'], { timeout: 20000, env: { ...process.env, NO_PROXY: '*' } });
    let stderr = '';
    run.stderr.on('data', (chunk) => { stderr += chunk; });
    run.stdout.resume();
    run.on('error', reject);
    run.on('close', (status) => resolve({ status, stderr }));
    run.stdin.end(command + BR);
  });
}

// #141: with Copy Request As cURL working again, some commands were not the
// request Send Request sends. Here each request goes both ways, sent by the
// extension and by the real curl running what was copied, and what the server
// receives has to be the same.
describe('Rest Client · a copied cURL command sends what Send Request sends', () => {
  let server: http.Server | undefined;
  let base = '';
  let folder = '';
  let clipboardBefore = '';
  const received: Received[] = [];
  const errors: string[] = [];
  const originalShowErrorMessage = vscode.window.showErrorMessage;

  async function open(name: string, lines: string[]): Promise<void> {
    const file = path.join(folder, `${name}.http`);
    const written = lines.join(BR) + BR;
    fs.writeFileSync(file, written);
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(document, { preview: false });
    // A file that was already open is read again from the disk a moment later, and until then the
    // editor holds what it had, or nothing at all: the command would find no request and say nothing.
    for (let i = 0; i < 100 && document.getText() !== written; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.strictEqual(document.getText(), written, `${name}.http is not shown as it was written`);
    errors.length = 0;
  }

  async function copied(): Promise<string> {
    await vscode.env.clipboard.writeText('p141-before');
    await vscode.commands.executeCommand('rest-client.copy-request-as-curl');
    return vscode.env.clipboard.readText();
  }

  /** The request both ways; the two that arrived, and the command. */
  async function bothWays(name: string, ...lines: string[]) {
    await open(name, lines);
    // Copied before sending: the response takes the focus.
    const command = await copied();
    assert.deepStrictEqual(errors, []);
    // Nothing is run but a curl command for the server of this test.
    assert.ok(/^(printf '%s' [\s\S]* \| )?curl --/.test(command) && (command.includes(` --url ${base}/`) || command.includes(` --url '${base}/`)), command);
    received.length = 0;
    await vscode.commands.executeCommand('rest-client.request');
    assert.strictEqual(received.length, 1, `Send Request: ${received.length} requests; ${JSON.stringify(errors)}`);
    const run = await inShell(command);
    assert.strictEqual(run.status, 0, `curl ended with ${run.status}${BR}${command}${BR}${run.stderr}`);
    assert.strictEqual(received.length, 2, `curl sent ${received.length - 1} requests: ${command}`);
    return { sent: comparable(received[0]), byCurl: comparable(received[1]), command };
  }

  before(async () => {
    await vscode.extensions.getExtension('vscode-restclient.restclient')!.activate();
    const config = vscode.workspace.getConfiguration('rest-client');
    await config.update('previewResponseInUntitledDocument', true, vscode.ConfigurationTarget.Global);
    folder = path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, 'p141');
    fs.mkdirSync(folder, { recursive: true });
    clipboardBefore = await vscode.env.clipboard.readText();
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage = (message: string, ...rest: unknown[]) => {
      errors.push(message);
      return (originalShowErrorMessage as (...all: unknown[]) => unknown).call(vscode.window, message, ...rest);
    };
    const made = http.createServer((q, r) => {
      const chunks: Buffer[] = [];
      q.on('data', (chunk) => chunks.push(chunk));
      q.on('end', () => {
        received.push({ method: q.method!, url: q.url!, headers: q.headers, body: Buffer.concat(chunks) });
        r.end('ok');
      });
    });
    await new Promise<void>((resolve, reject) => {
      made.once('error', reject);
      made.listen(0, LOOPBACK, resolve);
    });
    server = made;
    base = `http://${LOOPBACK}:${(made.address() as net.AddressInfo).port}`;
  });

  after(async () => {
    (vscode.window as { showErrorMessage: unknown }).showErrorMessage = originalShowErrorMessage;
    await vscode.env.clipboard.writeText(clipboardBefore);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const running = server;
    if (running) {
      await new Promise<void>((resolve) => running.close(() => resolve()));
    }
  });

  const FORM = 'Content-Type: application/x-www-form-urlencoded';
  const cases: [string, string, () => string[]][] = [
    ['form', 'a form whose values carry &, =, + and % encoded', () => [`POST ${base}/form`, FORM, '', 'a=hello%20world&b=1%2B1&c=x%26y%3Dz&p=50%25&d=a+b&e=%E9']],
    ['form-lines', 'a form written in several lines', () => [`POST ${base}/form`, FORM, '', 'a=1', '&b=2', '&a=3']],
    ['text', 'a body of several lines, with its indentation', () => [`POST ${base}/text`, 'Content-Type: text/plain', '', 'one', '  two', '\tthree', '', 'four']],
    ['signs', 'every sign a shell could take for its own', () => [`POST ${base}/signs`, 'Content-Type: text/plain', 'X-Signs: it\'s "$HOME" `id` \\ ! * ~ # ;', '', 'it\'s "$HOME" $(id) `id` \\n \\ ! * ~ # ; & | < >']],
    ['signs-lines', 'the same signs in a body of several lines', () => [`POST ${base}/signs`, 'Content-Type: text/plain', '', 'it\'s "$HOME" `id`', '\\n \\x41 \\ ! !!']],
    ['at', 'a body that starts with @, which is not a file', () => [`POST ${base}/at`, 'Content-Type: text/plain', '', '@here']],
    ['no-type', 'a body with no Content-Type', () => [`POST ${base}/no-type`, '', 'hello']],
    ['basic-colon', 'a Basic password with a colon', () => [`GET ${base}/basic`, 'Authorization: Basic user:pa:ss']],
    ['basic-space', 'a Basic password with a space', () => [`GET ${base}/basic`, 'Authorization: Basic admin total eclipse']],
    ['basic-ready', 'Basic credentials already in base64', () => [`GET ${base}/basic`, 'Authorization: Basic dXNlcjpwYXNz']],
    ['cookie', 'cookies, once and as written', () => [`GET ${base}/cookie`, 'Cookie: t=abc==; d=e%20f; n=e"q"']],
    ['query', 'a query with repeated names, in its order, and a name with no value', () => [`GET ${base}/query?b=1&a=2&b=3&flag&c=x%26y&d=a+b`]],
    ['empty-header', 'a header with no value', () => [`GET ${base}/empty`, 'X-Empty:', 'X-Full: yes']],
    ['paths', 'a body that looks like a path, which Git Bash would rewrite', () => [`POST ${base}/paths`, 'Content-Type: text/plain', '', '/api/x']],
    ['paths-form', 'a form with paths in it', () => [`POST ${base}/paths`, FORM, '', 'path=/usr/bin&b=/c:/d']],
    ['quote-tab', 'a quote after a control character, with what looks like a command', () => [`POST ${base}/quote`, 'Content-Type: text/plain', '', "\t';echo p141;#"]],
    ['no-body', 'a POST with no body, which says so', () => [`POST ${base}/no-body`, 'X-Test: p141']],
    ['propfind', 'a PROPFIND with no body, which says so too', () => [`PROPFIND ${base}/no-body`]],
    ['delete', 'a DELETE with no body, which says nothing', () => [`DELETE ${base}/no-body`]],
    ['json-string', 'a JSON document that is a string and looks like a path', () => [`POST ${base}/json`, 'Content-Type: application/json', '', '"/usr/bin"']],
    ['file-root', 'a file given from the root, without its drive on Windows', () => {
      const file = path.join(folder, 'root.txt');
      fs.writeFileSync(file, 'from the root');
      // Only when the folder is on the current drive, which is the one such a path means.
      const bare = file.replace(/^[a-z]:/i, '').replace(/\\/g, '/');
      return [`POST ${base}/file`, 'Content-Type: text/plain', '', `< ${path.resolve(bare).toLowerCase() === file.toLowerCase() ? bare : file}`];
    }],
    ['head', 'a HEAD', () => [`HEAD ${base}/head`, 'X-Test: p141']],
    // The server of this test runs on the Node of VS Code, and that of the oldest one does not know QUERY.
    ['method', 'a method other than the usual ones, with its body', () => [`${http.METHODS.includes('QUERY') ? 'QUERY' : 'SEARCH'} ${base}/method`, 'Content-Type: text/plain', '', 'select']],
    ['file', 'a file as the body, binary', () => {
      fs.writeFileSync(path.join(folder, "it's a file.bin"), Buffer.from([0, 1, 2, 13, 10, 255, 254, 39, 64]));
      return [`POST ${base}/file`, 'Content-Type: application/octet-stream', '', "< ./it's a file.bin"];
    }],
    ['file-variables', 'a file whose variables are replaced', () => {
      fs.writeFileSync(path.join(folder, 'variables.txt'), `one {{p141}}${BR}two${BR}`);
      return ['@p141 = value', '', `POST ${base}/file`, 'Content-Type: text/plain', '', '<@ ./variables.txt'];
    }],
    ['multipart', 'a multipart with a text and a file', () => {
      fs.writeFileSync(path.join(folder, 'part.txt'), `line one${BR}line two`);
      return [`POST ${base}/multipart`, 'Content-Type: multipart/form-data; boundary=XX', '',
        '--XX', 'Content-Disposition: form-data; name="t"', '', 'v', '--XX', 'Content-Disposition: form-data; name="f"; filename="part.txt"', '', '< ./part.txt', '--XX--'];
    }],
  ];

  for (const [name, title, lines] of cases) {
    it(`P-141 · ${title}`, async function () {
      this.timeout(60000);
      const { sent, byCurl, command } = await bothWays(name, ...lines());
      assert.deepStrictEqual(byCurl, sent, command);
    });
  }

  it('P-141 · a JSON body of several lines is copied in one, and is the same document', async function () {
    this.timeout(60000);
    const { sent, byCurl, command } = await bothWays('json', `POST ${base}/json`, 'Content-Type: application/json', '', '{', '  "a": "it\'s  two",', '  "b": [1,', '    2]', '}');
    assert.deepStrictEqual(JSON.parse(byCurl.body), JSON.parse(sent.body));
    const but = (request: typeof sent) => ({ ...request, body: '', headers: { ...request.headers, 'content-length': '' } });
    assert.deepStrictEqual(but(byCurl), but(sent));
    assert.ok(command.includes('{"a": "it\'\\\'\'s  two","b": [1,2]}'), command);
  });

  it('P-141 · a JSON body beyond ASCII arrives as it is', async function () {
    this.timeout(60000);
    const { sent, byCurl, command } = await bothWays('json-utf8', `POST ${base}/json`, 'Content-Type: application/json', '', '{"a": "ñ € 😀 \\u00e9 \\n"}');
    const read = (body: string) => JSON.parse(Buffer.from(body, 'latin1').toString('utf8'));
    assert.deepStrictEqual(read(sent.body), { a: 'ñ € 😀 é \n' });
    assert.deepStrictEqual(read(byCurl.body), read(sent.body), command);
  });

  it('P-141 · a text beyond ASCII arrives in UTF-8, on Windows too', async function () {
    this.timeout(60000);
    const { sent, byCurl, command } = await bothWays('text-utf8', `POST ${base}/text`, 'Content-Type: text/plain', '', 'ñ € 😀');
    assert.deepStrictEqual(byCurl, sent, command);
    assert.ok(command.includes('ñ € 😀'), command);
  });

  it('P-141 · JSON that is not a valid document is copied as written, line by line', async function () {
    this.timeout(60000);
    const { sent, byCurl, command } = await bothWays('json-lines', `POST ${base}/json`, 'Content-Type: application/json', '', '{"a": 1}', '{"a": 2}');
    assert.deepStrictEqual(byCurl, sent, command);
  });

  it('P-141 · a host that is not ASCII is copied as the host it is, in its ASCII form, with or without scheme', async () => {
    await open('host', ['GET https://café.com:8443/ñ?x=ü', 'Authorization: Bearer p141']);
    const withScheme = await copied();
    assert.ok(withScheme.includes("'https://xn--caf-dma.com:8443/%C3%B1?x=%C3%BC'"), withScheme);
    await open('host-bare', ['GET café.com/a']);
    const bare = await copied();
    assert.ok(bare.includes('--url xn--caf-dma.com/a'), bare);
    assert.deepStrictEqual(errors, []);
  });

  it('P-141 · a pasted cURL command that sends a binary file is copied with that file', async function () {
    this.timeout(60000);
    fs.writeFileSync(path.join(folder, 'image.bin'), Buffer.from([0, 137, 80, 78, 71, 255]));
    const { sent, byCurl, command } = await bothWays('curl-file', `curl ${base}/file -H 'Content-Type: image/png' --data-binary @image.bin`);
    assert.deepStrictEqual(byCurl, sent, command);
    assert.ok(command.includes('--data-binary'), command);
  });

  it('P-141 · brackets in the password of the address are the password, not a list of addresses', async () => {
    await open('brackets', ['GET http://u:[1-3]@[::1]:3000/a[1]']);
    assert.ok((await copied()).includes('--url \'http://u:%5B1-3%5D@'), await copied());
    assert.ok((await copied()).includes('@[::1]:3000/a%5B1%5D'));
  });

  it('P-141 · what would make curl read a file of this machine, or is no http request, gives an error and no command', async () => {
    // Each line in a file of its own: written over the one that is open, the editor may be caught with the file empty.
    for (const [n, line] of ['GET @.env', 'GET file://localhost/etc/passwd', 'GET file:/etc/passwd', 'GET FILE:/etc/passwd', 'GET dict:/127.0.0.1:1/x', 'WEBSOCKET ws://example.com/a', `GET ${'http://example.com/a'}${BR}@headers: x`].entries()) {
      await open(`refused-${n}`, [line]);
      assert.strictEqual(await copied(), 'p141-before', line);
      assert.strictEqual(errors.length, 1, `${line}: ${JSON.stringify(errors)}`);
    }
  });

  it('P-141 · a host that is not resolved gives an error, and no command with the credentials in it', async () => {
    await open('host-variable', ['GET https://{{p141nope}}/a', 'Authorization: Bearer p141']);
    assert.strictEqual(await copied(), 'p141-before');
    assert.strictEqual(errors.length, 1, JSON.stringify(errors));
    assert.ok(errors[0].includes('"https://{{p141nope}}/a" has no valid host'), errors[0]);
  });
});
