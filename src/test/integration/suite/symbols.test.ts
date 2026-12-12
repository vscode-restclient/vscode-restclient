import * as assert from 'assert';
import * as vscode from 'vscode';

// The outline (document symbols) names an unnamed request by its method and
// path. These pin what it shows for the three URL shapes a .http file can
// have, so that replacing url.parse() with the URL class changes nothing a
// user sees. url.parse() took `localhost:` for a protocol and showed
// "GET 3000/api"; that one is a fix, not a change. The host goes in the
// symbol's containerName, which the executeDocumentSymbolProvider command
// returns as '' for every symbol (the file-variable one included), so the
// host part is covered by the unit test of requestOutline instead.
describe('Rest Client · outline of a .http file', () => {
  async function symbolsOf(content: string): Promise<vscode.SymbolInformation[]> {
    const doc = await vscode.workspace.openTextDocument({ language: 'http', content });
    await vscode.window.showTextDocument(doc, { preview: false });
    for (let i = 0; i < 40; i++) {
      const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeDocumentSymbolProvider', doc.uri);
      if (symbols && symbols.length > 0) {
        return symbols;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('no document symbols in 10 s');
  }

  it('P-95 · an absolute URL shows method and path with query', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('GET https://api.example.com:8443/items?page=2 HTTP/1.1\n');
    const request = symbols.find((s) => s.name.startsWith('GET '));
    assert.ok(request, JSON.stringify(symbols.map((s) => s.name)));
    assert.strictEqual(request!.name, 'GET /items?page=2');
  });

  it('P-95 · a bare path is shown as written', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('POST /api/items?x=1\nContent-Type: application/json\n\n{}\n');
    const request = symbols.find((s) => s.name.startsWith('POST '));
    assert.ok(request, JSON.stringify(symbols.map((s) => s.name)));
    assert.strictEqual(request!.name, 'POST /api/items?x=1');
  });

  it('P-95 · a host without a scheme is shown whole, not cut at the colon', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('GET localhost:3000/api/items\n');
    const request = symbols.find((s) => s.name.startsWith('GET '));
    assert.ok(request, JSON.stringify(symbols.map((s) => s.name)));
    assert.strictEqual(request!.name, 'GET localhost:3000/api/items');
  });

  // P-112: a request can carry a free title for the outline (#646): the
  // `# @title` directive, or the text after the `###` that opens the block, as
  // in JetBrains. `@title` wins over `@name`, which wins over `###`, so a file
  // that names its requests keeps the outline it had.
  it('P-112 · "# @title" names the request in the outline, over its @name', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('# @title Créer un client (VIP)\n# @name createVip\nPOST /clients\n');
    assert.deepStrictEqual(symbols.map((s) => s.name), ['Créer un client (VIP)']);
  });

  it('P-112 · the text after "###" names the request, as in JetBrains; a bare "###" does not', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('### List the clients\n\nGET /clients\n\n###\nGET /orders\n');
    assert.deepStrictEqual(symbols.map((s) => s.name), ['List the clients', 'GET /orders']);
  });

  it('P-112 · "# @title" wins over the text after "###"', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('GET /first\n\n### Separator text\n# @title The real title\nGET /second\n');
    assert.deepStrictEqual(symbols.map((s) => s.name), ['GET /first', 'The real title']);
  });

  it('P-112 · "# @name" wins over the text after "###": the outline of a file that names its requests stays the same', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('GET /first\n\n### Create a client\n# @name createClient\nPOST /clients\n');
    assert.deepStrictEqual(symbols.map((s) => s.name), ['GET /first', 'createClient']);
  });

  it('P-112 · a banner\'s closing hashes are not part of the title; a # that ends a word is', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('################ AUTH ################\nGET /login\n\n### Learn C#\nGET /csharp\n');
    assert.deepStrictEqual(symbols.map((s) => s.name), ['AUTH', 'Learn C#']);
  });

  // `### ----------` is a common way to draw a line between requests. It named
  // the request `----------`, where it used to show its method and path.
  it('P-112 · a delimiter that is only decoration does not name the request; one with a letter or a digit does', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('### ----------\nGET /dashes\n\n### ==========\nGET /equals\n\n### * * * ###\nGET /stars\n\n### --- Órdenes ---\nGET /orders\n\n### 2\nGET /second\n');
    assert.deepStrictEqual(symbols.map((s) => s.name), ['GET /dashes', 'GET /equals', 'GET /stars', '--- Órdenes ---', '2']);
  });

  // No cURL command could be parsed (see "cURL commands" in send.test.ts), and
  // the outline parses every request without a name: one cURL command in a
  // file left the whole file without outline.
  it('P-115 · a cURL command is in the outline with its method and path, and so are the other requests of its file', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('GET https://api.example.com/first\n\n###\n\ncurl -d \'a=1\' https://api.example.com/second\n');
    assert.deepStrictEqual(symbols.map((s) => s.name), ['GET /first', 'POST /second']);
  });

  // #116: a cURL command with no URL yet is the usual state of one being
  // typed. It must not take the outline of the whole file with it.
  it('P-116 · a cURL command that has no URL yet is listed by its first line, and the rest of the file keeps its outline', async function () {
    this.timeout(30000);
    const symbols = await symbolsOf('GET https://api.example.com/first\n\n###\n\ncurl -X POST\n\n###\n\ncurl -k https://api.example.com/third\n');
    assert.deepStrictEqual(symbols.map((s) => s.name), ['GET /first', 'curl -X POST', 'GET /third']);
  });
});
