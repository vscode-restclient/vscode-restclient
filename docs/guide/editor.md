---
title: Editing .http files
parent: User guide
nav_order: 7
---
{% raw %}

# Editing .http files

Add language support for HTTP request, with features like **syntax highlight**, **auto completion**, **code lens** and **comment support**, when writing HTTP request in Visual Studio Code. By default, the language association will be automatically activated in two cases:

1. File with extension `.http` or `.rest`
2. First line of file follows standard request line in [RFC 2616](http://www.w3.org/Protocols/rfc2616/rfc2616-sec5.html), with `Method SP Request-URI SP HTTP-Version` format

If you want to enable language association in other cases, just change the language mode in the right bottom of `Visual Studio Code` to `HTTP`.

![HTTP Language](https://raw.githubusercontent.com/Huachao/vscode-restclient/master/images/http.png)

## Auto Completion

Currently, auto completion will be enabled for following seven categories:

1. HTTP Method
2. HTTP URL from request history
3. HTTP Header
4. System variables
5. Custom variables in current environment/file/request
6. MIME Types for `Accept` and `Content-Type` headers
7. Authentication scheme for `Basic` and `Digest`

In the editor, typing `# @` completes the directives the extension reads (`@name`, `@set`, `@assert`, `@timeout`, `@no-redirect`…). After `# @set`, it proposes the variable, from the environment and from the `{{names}}` the file uses, then the source: once the request has been sent under a `# @name`, the headers and the JSON paths of its last response, one level at a time; before that, the common headers (`location`, `etag`…).

## Navigate to Symbols in Request File

A single `http` file may define lots of requests and file level custom variables, it will be difficult to find the request/variable you want. We leverage from the _Goto Symbol Feature_ of _Visual Studio Code_ to support to navigate(goto) to request/variable with shortcut `Ctrl+Shift+O`(`Cmd+Shift+O` for macOS), or simply press `F1`, type `@`.
A request is listed under its `# @title`, else its `# @name`, else the text after the `###` delimiter that opens it (`### List the invoices`, as in JetBrains), else its method and URL. Text with no letter and no digit, such as a line drawn with `### ----------`, is not a name.
![Goto Symbols](https://raw.githubusercontent.com/Huachao/vscode-restclient/master/images/navigate.png)

{% endraw %}
