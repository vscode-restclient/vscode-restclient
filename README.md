# REST Client CE

**English** · [Español](https://github.com/vscode-restclient/vscode-restclient/blob/master/README.es.md)

**Send HTTP requests from a `.http` file and read the response in Visual Studio Code.** No account, no cloud, no paywall, no telemetry.

REST Client was created by [Huachao Mao](https://github.com/Huachao) and reached 7.5 million installs, rated 4.9 stars. Its last release was 0.25.1 in June 2022. Since August 2026 it is maintained here, by the [vscode-restclient organisation](https://github.com/vscode-restclient), on the same code and the same `.http` format, under the same MIT license.

![A request on the left, the response on the right](https://raw.githubusercontent.com/vscode-restclient/vscode-restclient/master/media/shots/01-send.png)

## Quick start

Install the extension (`F1`, `ext install`, then search for `rest-client`). Requests live in a plain text file with the `.http` (or `.rest`) extension, next to your code. Create `api.http` and write a request in it:

```http
GET https://httpbin.org/get
```

Click **Send Request** above the line (or press `Ctrl+Alt+R`, `Cmd+Alt+R` on macOS): the response opens beside the file, with its status, headers and body.

A file holds as many requests as you like, separated by `###`, and shares values through variables:

```http
@host = https://httpbin.org

### Read
GET {{host}}/get

### Create
POST {{host}}/post
Content-Type: application/json

{"name": "sample"}
```

Each request is sent on its own, from its own **Send Request** link. The [user guide](https://vscode-restclient.github.io/vscode-restclient/guide/) describes every part of the file: [writing requests](https://vscode-restclient.github.io/vscode-restclient/guide/requests.html), [variables](https://vscode-restclient.github.io/vscode-restclient/guide/variables.html), [environments](https://vscode-restclient.github.io/vscode-restclient/guide/environments.html), [directives](https://vscode-restclient.github.io/vscode-restclient/guide/directives.html).

## What is new since 0.25.1

Full details in the [CHANGELOG](https://github.com/vscode-restclient/vscode-restclient/blob/master/CHANGELOG.md); why the fork exists, its figures and the votes behind each feature on the [About page](https://vscode-restclient.github.io/vscode-restclient/about.html).

- **Fake data**: `{{$faker internet.email}}` — any [Faker](https://fakerjs.dev) module, lazily loaded, same syntax as rest-client-next.
- **A test suite** (<!-- tests:total -->300<!-- /tests --> tests: <!-- tests:unit -->200<!-- /tests --> unit and <!-- tests:integration -->100<!-- /tests --> integration, run inside a real VS Code), **0 vulnerabilities** in production dependencies (from 75), **400 packages** (from 1,487), **telemetry removed**.
- **Bugs fixed**: the response not showing up in Cursor, a re-sent request with mangled headers, a JSONPath with several matches returning only the first, XPath request variables.
- **A terminal runner** for CI (`npx @vscode-restclient/cli api.http`, `--junit`, GitHub Action) that **runs a whole file in order**, with later requests using earlier responses, and checks **assertions written in the file** (`# @assert status == 200`). In the editor, Send Request shows the verdict of the assertions under the response.
- **`# @set token = response.body.$.token`**: a value taken from a response and kept for the requests that follow, in this file or any other, in the editor, the terminal runner and the MCP server alike. Same syntax as rest-client-next; it belongs to the environment selected when it was sent and lives in memory only.
- **The JetBrains format, complete**: `http-client.env.json` / `http-client.private.env.json`, `import ./other.http`, `run #name`, request variables across files, `{{$secret NAME}}`, `{{$uuid}}`, `{{$isoTimestamp}}`, `{{$random.integer(min,max)}}`.
- **Streaming**: `text/event-stream` painted as it arrives; `WEBSOCKET` requests.
- **The `QUERY` method** ([draft-ietf-httpbis-safe-method-w-body](https://www.ietf.org/archive/id/draft-ietf-httpbis-safe-method-w-body-05.html)): safe and idempotent like `GET`, but with a request body — highlighting, completion, snippet and terminal runner included.
- **Tools for agents**: language-model tools in VS Code and an MCP server (`restclient mcp`).
- **Your data where you want it**: the selected environment is kept per window, and `rest-client.dataLocation` keeps history, cookies and saved responses in `~/.rest-client` (default), in a `.rest-client/` folder of each project, or in VS Code's own storage.
- The interface is available in English and Spanish.

Your `rest-client.*` settings, history, cookies and environments keep working unchanged: the selected environment carries over to each workspace the first time it opens.

## Two more examples

**Chain requests.** `# @set` keeps a value of the response for the requests that follow, in this file or any other:

```http
# @name login
# @set token = response.body.$.access_token
POST https://api.example.com/login
Content-Type: application/json

{"user": "foo", "password": "bar"}

###
GET https://api.example.com/invoices
Authorization: Bearer {{token}}
```

**Test an API in CI.** `# @assert` lines are checked by Send Request in the editor and by the [terminal runner](https://vscode-restclient.github.io/vscode-restclient/tools/runner.html), which runs a whole file in order and exits with 1 when an assertion fails:

```http
GET https://api.example.com/health

# @assert status == 200
# @assert header.content-type contains json
```

```console
$ npx @vscode-restclient/cli api.http --junit report.xml
```

## Install

Press `F1`, type `ext install` then search for `rest-client`.

## Documentation

The reference is the [documentation site](https://vscode-restclient.github.io/vscode-restclient/): the [user guide](https://vscode-restclient.github.io/vscode-restclient/guide/), the [settings](https://vscode-restclient.github.io/vscode-restclient/guide/settings.html), the [commands](https://vscode-restclient.github.io/vscode-restclient/guide/commands.html) and the [tools](https://vscode-restclient.github.io/vscode-restclient/tools/) (terminal runner, MCP server, GitHub Action).

[Huachao Mao's original README](https://github.com/Huachao/vscode-restclient/blob/master/README.md) describes 0.25.1, and the answers that link to its sections still find them there. Where the two differ, the site is the reference for what ships here: `$aadToken` and the settings that are gone, for instance, are only in his.

## Migrating from REST Client

Nothing to do. The `.http` format is identical — JetBrains uses it too — and **your `rest-client.*` settings are still read**, so eight years of configuration keep working. Your history, cookies and environments are read from the same `~/.rest-client` folder, so you keep them too. The selected environment is now kept per window, so switching to `prod` in one window no longer switches the others; each workspace starts with the one you had selected.

The interface is available in English and Spanish.

## Not covered

No Postman-style GUI, no cloud collections, no team sync, no accounts. The product is a text file in your repository and it stays that way.

From the JetBrains format, `run #name (@var = value)` inline overrides and `> {% … %}` response scripts are not supported yet. WebSocket needs the `WebSocket` built into Node 22 or newer (VS Code ships it; older `node` binaries get a clear message).

## Credit

All the hard-won behaviour in here is Huachao Mao's work, kept under MIT. Changes are offered back upstream. If the original comes back to life, so much the better.

## License

[MIT License](https://github.com/vscode-restclient/vscode-restclient/blob/master/LICENSE)

## Change Log

See CHANGELOG [here](https://github.com/vscode-restclient/vscode-restclient/blob/master/CHANGELOG.md)

## Special Thanks

All the amazing [contributors](https://github.com/Huachao/vscode-restclient/graphs/contributors)❤️

## Feedback

Please provide feedback through the [GitHub Issue](https://github.com/vscode-restclient/vscode-restclient/issues) system, or fork the repository and submit PR.
