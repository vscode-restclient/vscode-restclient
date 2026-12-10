---
title: User guide
nav_order: 2
---
{% raw %}

# User guide

Writing and sending requests from a `.http` file: the language, directives, variables, authentication, environments, settings and commands.

## Main Features

- Send/Cancel/Rerun **HTTP request** in editor and view response in a separate pane with syntax highlight
- Send **GraphQL query** and author **GraphQL variables** in editor
- Send **cURL command** in editor and copy HTTP request as `cURL command`
- Auto save and view/clear request history
- Compose _MULTIPLE_ requests in a single file (separated by `###` delimiter)
- View image response directly in pane
- Save raw response and response body only to local disk
- Fold and unfold response body
- Customize font(size/family/weight) in response preview
- Preview response with expected parts(_headers only_, _body only_, _full response_ and _both request and response_)
- Authentication support for:
  - Basic Auth
  - Digest Auth
  - SSL Client Certificates
  - Azure Active Directory v2 (v1 deprecated since 2023 was removed, use v2 instead)
  - OIDC
  - Microsoft Identity Platform
  - AWS Signature v4
  - AWS Cognito
- Environments and custom/system variables support
  - Use variables in any place of request(_URL_, _Headers_, _Body_)
  - Support **environment**, **file**, **request** and **prompt** custom variables
  - Interactively assign **prompt** custom variables per request
  - Auto completion and hover support for both **environment**, **file** and **request** custom variables
  - Diagnostic support for **request**, **file** and **prompt** custom variables
  - Go to definition support for **request** and **file** custom variables
  - Find all references support _ONLY_ for **file** custom variables
  - Provide system dynamic variables
    - `{{$guid}}`
    - `{{$randomInt min max}}`
    - `{{$timestamp [offset option]}}`
    - `{{$datetime rfc1123|iso8601 [offset option]}}`
    - `{{$localDatetime rfc1123|iso8601 [offset option]}}`
    - `{{$processEnv [%]envVarName}}`
    - `{{$dotenv [%]variableName}}`
  - Easily create/update/delete environments and environment variables in setting file
  - File variables can reference both custom and system variables
  - Support environment switch
  - Support shared environment to provide variables that available in all environments
- Generate code snippets for **HTTP request** in languages like `Python`, `JavaScript` and more!
- Remember Cookies for subsequent requests
- Proxy support
- Send SOAP requests, as well as snippet support to build SOAP envelope easily
- `HTTP` language support
  - `.http` and `.rest` file extensions support
  - Syntax highlight (Request and Response)
  - Auto completion for method, url, header, custom/system variables, mime types and so on
  - Comments (line starts with `#` or `//`) support
  - Support `json` and `xml` body indentation, comment shortcut and auto closing brackets
  - Code snippets for operations like `GET` and `POST`
  - Support navigate to symbol definitions(request and file level custom variable) in open `http` file
  - CodeLens support to add an actionable link to send request
  - Fold/Unfold for request block
- Support for Markdown fenced code blocks with either `http` or `rest`

{% endraw %}
