---
title: Writing requests
parent: User guide
nav_order: 1
---
{% raw %}

# Writing requests

## Your first request

In editor, type an HTTP request as simple as below:

```http
https://example.com/comments/1
```

Or, you can follow the standard [RFC 2616](http://www.w3.org/Protocols/rfc2616/rfc2616-sec5.html) that including request method, headers, and body.

```http
POST https://example.com/comments HTTP/1.1
content-type: application/json

{
    "name": "sample",
    "time": "Wed, 21 Oct 2015 18:27:50 GMT"
}
```

## Select Request Text

If you need to store multiple requests in the same file and execute them at your convenience, REST Client Extension has got you covered. By using the three or more consecutive `#` symbol as a delimiter, you can create a separation between the requests that the extension can recognize. Once you have done this, simply place your cursor between the delimiters of the desired request, issue it as usual, and the extension will send it out without any hassle. Text after the delimiter (`### List the invoices`) is not sent: it names the request in the outline when the request has no `# @name` (see [Navigate to Symbols in Request File](editor.md#navigate-to-symbols-in-request-file)).

```http
GET https://example.com/comments/1 HTTP/1.1

###

GET https://example.com/topics/1 HTTP/1.1

###

POST https://example.com/comments HTTP/1.1
content-type: application/json

{
    "name": "sample",
    "time": "Wed, 21 Oct 2015 18:27:50 GMT"
}
```

REST Client extension also provides the flexibility that you can send the request with your selected text in editor.

## Making Request

![rest-client](https://raw.githubusercontent.com/Huachao/vscode-restclient/master/images/usage.gif)

### Request Line

The first non-empty line of the selection (or document if nothing is selected) is the _Request Line_.
Below are some examples of _Request Line_:

```http
GET https://example.com/comments/1 HTTP/1.1
```

```http
GET https://example.com/comments/1
```

```http
https://example.com/comments/1
```

If request method is omitted, request will be treated as **GET**, so above requests are the same after parsing.

#### Query Strings

You can always write query strings in the request line, like:

```http
GET https://example.com/comments?page=2&pageSize=10
```

Sometimes there may be several query parameters in a single request, putting all the query parameters in _Request Line_ is difficult to read and modify. So we allow you to spread query parameters into multiple lines(one line one query parameter), we will parse the lines in immediately after the _Request Line_ which starts with `?` and `&`, like

```http
GET https://example.com/comments
    ?page=2
    &pageSize=10
```

### Request Headers

Once you've written your _Request line_, the lines that immediately follow until the first empty line will be parsed as _Request Headers_. These headers should follow the standard `field-name: field-value` format, with each line representing a single header. By default if you don't explicitly specify a `User-Agent` header, `REST Client Extension` will automatically add one with the value `vscode-restclient`. However, if you want to change the default value, you can do so in the `rest-client.defaultHeaders` setting.

Below are examples of _Request Headers_:

```http
User-Agent: rest-client
Accept-Language: en-GB,en-US;q=0.8,en;q=0.6,zh-CN;q=0.4
Content-Type: application/json
```

### Request Body

If you want to provide a request body, simply add a blank line following the request headers, as demonstrated in the POST example of [Your first request](#your-first-request). Anything written after the blank line will be treated as _Request Body_ content. Here are some examples:

```http
POST https://example.com/comments HTTP/1.1
Content-Type: application/xml
Authorization: token xxx

<request>
    <name>sample</name>
    <time>Wed, 21 Oct 2015 18:27:50 GMT</time>
</request>
```

You can also specify file path to use as a body, which starts with `< `, the file path(_whitespaces_ should be preserved) can be either in absolute or relative(relative to workspace root or current http file) formats:

```http
POST https://example.com/comments HTTP/1.1
Content-Type: application/xml
Authorization: token xxx

< C:\Users\Default\Desktop\demo.xml
```

```http
POST https://example.com/comments HTTP/1.1
Content-Type: application/xml
Authorization: token xxx

< ./demo.xml
```

If you want to use variables in that file, you'll have to use an `@` to ensure variables are processed when referencing a file (UTF-8 is assumed as the default encoding)

```http
POST https://example.com/comments HTTP/1.1
Content-Type: application/xml
Authorization: token xxx

<@ ./demo.xml
```

to override the default encoding, simply type it next to the `@` like the below example

```http
POST https://example.com/comments HTTP/1.1
Content-Type: application/xml
Authorization: token xxx

<@latin1 ./demo.xml
```

When content type of request body is `multipart/form-data`, you may have the mixed format of the request body as follows:

```http
POST https://api.example.com/user/upload
Content-Type: multipart/form-data; boundary=----WebKitFormBoundary7MA4YWxkTrZu0gW

------WebKitFormBoundary7MA4YWxkTrZu0gW
Content-Disposition: form-data; name="text"

title
------WebKitFormBoundary7MA4YWxkTrZu0gW
Content-Disposition: form-data; name="image"; filename="1.png"
Content-Type: image/png

< ./1.png
------WebKitFormBoundary7MA4YWxkTrZu0gW--
```

When content type of request body is `application/x-www-form-urlencoded`, you may even divide the request body into multiple lines. And each key and value pair should occupy a single line which starts with `&`:

```http
POST https://api.example.com/login HTTP/1.1
Content-Type: application/x-www-form-urlencoded

name=foo
&password=bar
```

> When your mouse is over the document link, you can `Ctrl+Click`(`Cmd+Click` for macOS) to open the file in a new tab.

## Making GraphQL Request

With [GraphQL](https://www.graphql.com/) support in REST Client extension, you can author and send `GraphQL` query using the request body. Besides that you can also author GraphQL variables in the request body. GraphQL variables part in request body is optional, you also need to add a **blank line** between GraphQL query and variables if you need it.

You can specify a request as `GraphQL Request` by adding a custom request header `X-Request-Type: GraphQL` in your headers. The following code illustrates this:

```http
POST https://api.github.com/graphql
Content-Type: application/json
Authorization: Bearer xxx
X-REQUEST-TYPE: GraphQL

query ($name: String!, $owner: String!) {
  repository(name: $name, owner: $owner) {
    name
    fullName: nameWithOwner
    description
    diskUsage
    forkCount
    stargazers(first: 5) {
        totalCount
        nodes {
            login
            name
        }
    }
    watchers {
        totalCount
    }
  }
}

{
    "name": "vscode-restclient",
    "owner": "Huachao"
}
```

## Making cURL Request

![cURL Request](https://raw.githubusercontent.com/Huachao/vscode-restclient/master/images/curl-request.png)
We add the capability to directly run [curl request](https://curl.haxx.se/) in REST Client extension. The issuing request command is the same as raw HTTP one. REST Client will automatically parse the request with specified parser.

Paste the command as it is written for a POSIX shell, which is what a browser gives with *Copy as cURL (bash)* or *(POSIX)*. Its words are told apart the way that shell does it: `'…'`, `"…"` with `\"`, the `$'…'` a browser writes when it copies a request, and a backslash at the end of a line to go on in the next one. Options written together (`-sSL`) and a value written right after its option (`-XPOST`) are understood. The command ends at a `|`, a `;`, a `&&` or a `#` outside quotes. Nothing is expanded: `$NAME` and `$(…)` are text, and the variables are the `{{…}}` of the file. The terminal runner reads a command the same way.

The request is sent by the extension, not by curl. These options say what to send, and have an effect:

- `-X`, `--request`
- `--url`
- `-H`, `--header`; a header given this way wins over the options below that stand for one
- `-I`, `--head`
- `-b`, `--cookie` (no cookie jar file support)
- `-u`, `--user` (Basic auth only), and `--oauth2-bearer`
- `-A`, `--user-agent`, `-e`, `--referer` and `-r`, `--range`
- `-d`, `--data`, `--data-ascii`, `--data-binary`, `--data-raw`: several are joined with `&`. A single `-d @file` sends that file; `--data-raw` never reads a file.
- `--data-urlencode`, as `content`, `=content` or `name=content`
- `--json`; several are joined into one document
- `-G`, `--get`: the data goes in the query string

The options about how the transfer is made are accepted and have no effect: `-k`, `-s`, `-L`, `--compressed`, `-o file`, `--max-time 5`, `--cert`, `--proxy`, `--resolve` and the like. Following redirects, certificates, proxies and timeouts are those of the [settings](settings.md).

A command that cannot be sent as curl would send it is not sent, and an error says why:

- one with no URL, or with more than one, or with a second request after `--next`;
- one that uploads a form or a file (`-F`, `--form`, `--form-string`, `-T`, `--upload-file`), or that mixes `-d @file` with other data or with `-G`;
- one that takes its options, its headers or its query from somewhere else (`-K`, `--config`, `-H @file`, `--url-query`, `--expand-…`, `--data-urlencode` reading a file);
- one that signs in another way (`--digest`, `--ntlm`, `--negotiate`, `--anyauth`, `--aws-sigv4`), or sets a condition on a date (`-z`);
- one copied for `cmd` or PowerShell, whose lines end in `^` or in a backquote.

## Import and run

Files import each other and run each other's requests. A request's response is available in every file that imports it.

```http
import ./lib/auth.http

run #login

###
GET {{host}}/invoices
Authorization: Bearer {{login.response.body.$.token}}
X-Api-Key: {{$secret API_KEY}}
```

## Streaming and WebSocket

`text/event-stream` — how every AI API answers in 2026 — is painted in the response panel **as it arrives**. Cancel keeps what came in. `sse.count`, `sse.first` and `sse.last` can be asserted.

![An SSE response growing event by event](https://raw.githubusercontent.com/vscode-restclient/vscode-restclient/master/media/shots/05-stream.png)

`WEBSOCKET wss://host/socket` with the JetBrains syntax: messages in the body separated by `===`, `# @timeout 3000` to say how long to listen, and a transcript (`>>` sent, `<<` received) as the response.

{% endraw %}
