---
title: Home
nav_order: 1
---

{% raw %}

# REST Client CE

Send HTTP requests from a `.http` file and read the response in Visual Studio Code. No account, no cloud, no paywall, no telemetry.

## Quick start

Install the extension (`F1`, `ext install`, then search for `rest-client`), create a file named `api.http` and write in it:

```http
@host = https://httpbin.org

### Create a comment
# @name create
POST {{host}}/post HTTP/1.1
Content-Type: application/json

{
    "text": "Hello",
    "id": "{{$guid}}"
}

### Read it back
GET {{host}}/anything/{{create.response.body.$.json.id}}
```

A **Send Request** link appears above each request. Click the first one: the response opens beside the file. Then click the second: it reuses the `id` the first response sent back.

Each part of this file has a name, used throughout this site:

| Line | What it is | Its name |
|---|---|---|
| `@host = https://httpbin.org` | a value for the whole file, used as `{{host}}` | [file variable](#file-variable) |
| `### Create a comment` | starts a new request; its text names the request in the outline, unless the request has a `# @title` or a `# @name` (here, `create`) | [delimiter](#delimiter) |
| `# @name create` | a line that tells the extension something about the request | [directive](#directive) |
| `POST {{host}}/post HTTP/1.1` | the method, the URL and, optionally, the HTTP version | [request line](#request-line) |
| `Content-Type: application/json` | one header per line, up to the first blank line | [headers](#headers) |
| `{ "text": … }` | everything after the blank line | [body](#body) |
| `{{$guid}}` | a value the extension computes when the request is sent | [system variable](#system-variable) |
| `{{create.response.body.$.json.id}}` | a part of the latest response of the request named `create` | [request variable](#request-variable) |

## Glossary

Request file
: A text file with the `.http` or `.rest` extension that holds one or more requests. Requests can also be written in a Markdown fenced code block marked `http` or `rest`. See [Writing requests](guide/requests.md).

Request block
: One request and the lines that belong to it, between two delimiters. Send Request sends the block the cursor is in. See [Select Request Text](guide/requests.md#select-request-text).

<span id="delimiter"></span>Delimiter
: A line of three or more `#` (`###`) that separates two request blocks. Text after it (`### Read it back`) is not sent: it names the request in the outline, unless the request has a `# @title` or a `# @name`, which win over it. See [Navigate to Symbols](guide/editor.md#navigate-to-symbols-in-request-file).

<span id="request-line"></span>Request line
: The first line of a request: method, URL, HTTP version. Without a method, the request is a `GET`. See [Request Line](guide/requests.md#request-line).

<span id="headers"></span>Headers
: The lines right after the request line, one `Name: value` per line, up to the first blank line. See [Request Headers](guide/requests.md#request-headers).

<span id="body"></span>Body
: Everything after the blank line that ends the headers, up to the next delimiter. It can also come from a file (`< ./data.json`). See [Request Body](guide/requests.md#request-body).

Comment
: A line that starts with `#` or `//`. It is not sent.

<span id="directive"></span>Directive
: A comment of the form `# @name value` in a request block that tells the extension something about the request. `@name`, `@title`, `@note`, `@no-redirect` and `@prompt` go above the request line; `@set` and `@assert` are read anywhere in the block. See [Directives](guide/directives.md).

<span id="file-variable"></span>File variable
: `@name = value` on a line of its own, usable as `{{name}}` in every request of the file. See [File Variables](guide/variables.md#file-variables).

<span id="request-variable"></span>Request variable
: `{{requestName.response.body.$.path}}`: a part of the request or of the latest response of a request named with `# @name`. See [Request Variables](guide/variables.md#request-variables).

<span id="system-variable"></span>System variable
: `{{$guid}}`, `{{$timestamp}}`, `{{$processEnv NAME}}`, `{{$secret NAME}}`…: a value the extension computes when the request is sent. See [System Variables](guide/variables.md#system-variables).

Prompt variable
: `# @prompt name`: a value asked for each time the request is sent. See [Prompt Variables](guide/variables.md#prompt-variables).

Environment
: A named set of variables (`dev`, `prod`…), picked in the status bar, so the same file can be sent to different servers. Defined in the settings or in `http-client.env.json`. See [Environments](guide/environments.md).

`import` and `run`
: `import ./other.http` makes the variables and named requests of another file available; `run #name` sends a named request. See [Import and run](guide/requests.md#import-and-run).

## Where to go next

- [User guide](guide/index.md): writing and sending requests.
- [Tools](tools/index.md): the terminal runner, the MCP server and the GitHub Action.
- [About](about.md): why this fork exists, and what it adds.
- [Contributing](contributing/index.md): building, testing and changing the extension.

{% endraw %}
