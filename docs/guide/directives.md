---
title: Directives
parent: User guide
nav_order: 5
---
{% raw %}

# Directives

## Per-request Settings

REST Client Extension also supports request-level settings for each independent request. The syntax is similar with the request name definition, `# @settingName [settingValue]`, a required setting name as well as the optional setting value. Available settings are listed as following:

| Name          | Syntax             | Description                                                   |
| ------------- | ------------------ | ------------------------------------------------------------- |
| note          | `# @note`          | Use for request confirmation, especially for critical request |
| no-redirect   | `# @no-redirect`   | Don't follow the 3XX response as redirects                    |
| no-cookie-jar | `# @no-cookie-jar` | Don't save cookies in the cookie jar                          |
| allow-unresolved | `# @allow-unresolved` | Send the request even if a `{{variable}}` cannot be resolved: the text goes as it is |
| set | `# @set name = response.body.$.path` | Keep a value of the response in `name` for the requests that follow (see below) |
| title | `# @title List the invoices` | Name the request in the outline, over its `@name`; nothing is sent |

> All the above leading `#` can be replaced with `//`

`# @set` takes a value from the response once it arrives and keeps it in `name` for the requests that follow, in this file or in any other: `response.body.$.path` for a field of a JSON body, `response.body` for the whole body, `response.headers.Name` for a header (case does not matter). The `response.` prefix is optional, and a request can have several `# @set` lines. The paths are those of `# @assert`: dotted names and `[n]` indexes. XPath, JSONPath filters, wildcards and `..` are not supported there yet, and a `# @set` line that uses one is reported instead of applied. A value taken from a response is used as it is: a `{{…}}` inside it is not resolved again, whether it is used directly or through a file variable (`@auth = Bearer {{token}}`).

```http
# @name login
# @set token = response.body.$.access_token
POST {{baseUrl}}/login HTTP/1.1
Content-Type: application/json

{"user": "foo", "password": "bar"}
```

```http
GET {{baseUrl}}/comments HTTP/1.1
Authorization: Bearer {{token}}
```

A captured value takes the place of the selected environment's value for the rest of the session, and a file's `@name = …` still wins over it. It belongs to the environment the request was sent with (its name and the `http-client.env.json` that defines it), so a token taken against `dev` is never sent to `prod`, and it lives in memory only: an editor window, one run of the terminal runner, an MCP server process. The captured values are not saved anywhere; like any other variable, they appear in the history of the requests that use them. When the source finds nothing, the variable keeps its previous value: the editor says so, and the runner marks that request as failed.

## Assertions

```http
# @name login
POST {{host}}/auth
Content-Type: application/json

{"user": "ana"}

# @assert status == 200
# @assert body.$.token exists
# @assert header.content-type contains json
# @assert time < 2000
```

Assertions are `@` comments, so any other tool that reads the format just ignores them.

In the editor, Send Request shows the verdict of each assertion under the response, and the status bar counts them. Running the whole file in order is the job of the [terminal runner](../tools/runner.md): `restclient api.http` runs it and reports every assertion.

{% endraw %}
