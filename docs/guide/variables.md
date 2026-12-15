---
title: Variables
parent: User guide
nav_order: 3
---
{% raw %}

# Variables

We support two types of variables, one is **Custom Variables** which is defined by user and can be further divided into **Environment Variables**, **File Variables**, **Prompt Variables**, and **Request Variables**, the other is **System Variables** which is a predefined set of variables out-of-box.

The reference syntax of system and custom variables types has a subtle difference, for the former the syntax is `{{$SystemVariableName}}`, while for the latter the syntax is `{{CustomVariableName}}`, without preceding `$` before variable name. The definition syntax and location for different types of custom variables are different. Notice that when the same name used for custom variables, request variables takes higher resolving precedence over file variables, file variables takes higher precedence over environment variables.

A reference that cannot be resolved is an error, not text: the editor does not send the request and names the variable; the terminal runner marks the request `ERROR`, names it and exits with 1; the MCP server returns it as an error. The same goes for the content of a body file given with `<@`: the message names the file. A file that is itself a template, with `{{…}}` meant for the server, goes with `<` instead of `<@`, which sends it as it is. To send a request whose text is meant to carry `{{…}}` (a body that is itself a template, for instance), add `# @allow-unresolved` to it.

## Custom Variables

Custom variables can cover different user scenarios with the benefit of environment variables, file variables, and request variables. Environment variables are mainly used for storing values that may vary in different environments. Since environment variables are directly defined in Visual Studio Code setting file, they can be referenced across different `http` files. File variables are mainly used for representing values that are constant throughout the `http` file. Request variables are used for the chaining requests scenarios which means a request needs to reference some part(header or body) of another request/response in the _same_ `http` file, imagine we need to retrieve the auth token dynamically from the login response, request variable fits the case well. Both file and request variables are defined in the `http` file and only have **File Scope**.

### Environment Variables

Environment variables are defined with the environments: see [Environment Variables](environments.md#environment-variables).

### File Variables

For file variables, the definition follows syntax **`@variableName = variableValue`** which occupies a complete line. And variable name **MUST NOT** contain any spaces. As for variable value, it can consist of any characters, even whitespaces are allowed for them (leading and trailing whitespaces will be trimmed). If you want to preserve some special characters like line break, you can use the _backslash_ `\` to escape, like `\n`; a backslash before any other character leaves that character. Quotes around the whole value are removed, and what is inside them is kept, blanks included: `@pad = "  x  "` is `  x  ` with its spaces, `@empty = ""` is empty, and single quotes work the same way. A quote that does not close at the end of the line (`"a" "b"`, `"open`) is part of the value. To keep the quotes, escape them: `@name = \"John\"` is `"John"` in the editor and in the terminal runner, and older versions of the editor, which did not remove quotes, read it the same way. File variable value can even contain references to all of other kinds of variables. For instance, you can create a file variable with value of other [request variables](#request-variables) like `@token = {{loginAPI.response.body.token}}`. When referencing a file variable, you can use the _percent_ `%` to percent-encode the value.

File variables can be defined in a separate request block only filled with variable definitions, as well as define request variables before any request url, which needs an extra blank line between variable definitions and request url. However, no matter where you define the file variables in the `http` file, they can be referenced in any requests of whole file. For file variables, you can also benefit from some `Visual Studio Code` features like _Go To Definition_ and _Find All References_. Below is a sample of file variable definitions and references in an `http` file.

```http
@hostname = api.example.com
@port = 8080
@host = {{hostname}}:{{port}}
@contentType = application/json
@createdAt = {{$datetime iso8601}}
@modifiedBy = {{$processEnv USERNAME}}

###

@name = Strunk & White

GET https://{{host}}/authors/{{%name}} HTTP/1.1

###

PATCH https://{{host}}/authors/{{%name}} HTTP/1.1
Content-Type: {{contentType}}

{
    "content": "foo bar",
    "created_at": "{{createdAt}}",
    "modified_by": "{{modifiedBy}}"
}

```

A comment right above a file variable describes it: hovering `{{token}}`, or picking it in the completion list, shows the text next to the value. A blank line, another variable, a `###` separator or a directive (`# @name`…) ends it, and the value itself is read as before.

```http
# Token from the admin console, valid 24 hours
@token = abc123
```
A file variable can be written in double or single quotes, which are not part of its value: `@pad = "  x  "` keeps its spaces, `@empty = ""` is empty, and `\"` inside double quotes is a quote. The editor and the runner read it the same way.

### Prompt Variables

With prompt variables, user can input the variables to be used when sending a request. This gives a flexibility to change most dynamic variables without having to change the `http` file. User can specify more than one prompt variables. The definition syntax of prompt variables is like a single-line comment by adding the syntax before the desired request url with the following syntax **`// @prompt {var1}`** or **`# @prompt {var1}`**. A variable description is also assignable using **`// @prompt {var1} {description}`** or **`# @prompt {var1} {description}`** which will prompt an input popup with a desired description message.

The user input will be hidden as typed if the variable is any one of these names: `password`, `Password`, `PASSWORD`, `passwd`, `Passwd`, `PASSWD`, `pass`, `Pass`, `PASS`.

The reference syntax is the same as others, follows **`{{var}}`**. The prompt variable will override any preceding assigned variable and will never be stored to be used in other requests.

```http
@hostname = api.example.com
@port = 8080
@host = {{hostname}}:{{port}}
@contentType = application/json

###
# @prompt username
# @prompt refCode Your reference code display on webpage
# @prompt otp Your one-time password in your mailbox
POST https://{{host}}/verify-otp/{{refCode}} HTTP/1.1
Content-Type: {{contentType}}

{
    "username": "{{username}}",
    "otp": "{{otp}}"
}

```

### Request Variables

Request variables are similar to file variables in some aspects like scope and definition location. However, they have some obvious differences. The definition syntax of request variables is just like a single-line comment, and follows **`// @name requestName`** or **`# @name requestName`** just before the desired request url. You can think of request variable as attaching a _name metadata_ to the underlying request, and this kind of requests can be called with **Named Request**, while normal requests can be called with **Anonymous Request**. Other requests can use `requestName` as an identifier to reference the expected part of the named request or its latest response. Notice that if you want to refer the response of a named request, you need to manually trigger the named request to retrieve its response first, otherwise the plain text of variable reference like `{{requestName.response.body.$.id}}` will be sent instead.

The reference syntax of a request variable is a bit more complex than other kinds of custom variables. The request variable reference syntax follows `{{requestName.(response|request).(body|headers).(*|JSONPath|XPath|Header Name)}}`. You have two reference part choices of the response or request: _body_ and _headers_. For _body_ part, you can use `*` to reference the full response body, and for `JSON` and `XML` responses, you can use [JSONPath](http://goessner.net/articles/JsonPath/) and [XPath](https://developer.mozilla.org/en-US/docs/Web/XPath) to extract specific property or attribute. For example, if a JSON response returns body `{"id": "mock"}`, you can set the JSONPath part to `$.id` to reference the id. For _headers_ part, you can specify the header name to extract the header value. Additionally, the header name is _case-insensitive_.

> If the _JSONPath_ or _XPath_ of body, or _Header Name_ of headers can't be resolved, the plain text of variable reference will be sent instead. And in this case, diagnostic information will be displayed to help you to inspect this. And you can also hover over the request variables to view the actual resolved value.

Below is a sample of request variable definitions and references in an `http` file.

```http

@baseUrl = https://example.com/api

# @name login
POST {{baseUrl}}/api/login HTTP/1.1
Content-Type: application/x-www-form-urlencoded

name=foo&password=bar

###

@authToken = {{login.response.headers.X-AuthToken}}

# @name createComment
POST {{baseUrl}}/comments HTTP/1.1
Authorization: {{authToken}}
Content-Type: application/json

{
    "content": "fake content"
}

###

@commentId = {{createComment.response.body.$.id}}

# @name getCreatedComment
GET {{baseUrl}}/comments/{{commentId}} HTTP/1.1
Authorization: {{authToken}}

###

# @name getReplies
GET {{baseUrl}}/comments/{{commentId}}/replies HTTP/1.1
Accept: application/xml

###

# @name getFirstReply
GET {{baseUrl}}/comments/{{commentId}}/replies/{{getReplies.response.body.//reply[1]/@id}}

```

![The token from one response used in the next request](https://raw.githubusercontent.com/vscode-restclient/vscode-restclient/master/media/shots/02-chain.png)

## System Variables

System variables provide a pre-defined set of variables that can be used in any part of the request(Url/Headers/Body) in the format `{{$variableName}}`. Currently, we provide a few dynamic variables which you can use in your requests. The variable names are _case-sensitive_.

- `{{$aadV2Token [new] [AzureCloud|AzureChinaCloud|AzureUSGovernment|ppe] [appOnly ][scopes:<scope[,]>] [tenantid:<domain|tenantId>] [clientid:<clientId>]}}`: Add an Azure Active Directory token based on the following options (must be specified in order):

  `new`: Optional. Specify `new` to force re-authentication and get a new token for the specified directory. Default: Reuse previous token for the specified tenantId and clientId from an in-memory cache. Expired tokens are refreshed automatically. (Restart Visual Studio Code to clear the cache.)

  `AzureCloud|AzureChinaCloud|AzureUSGovernment|ppe`: Optional. Specify sovereign cloud (or `ppe` for internal testing) to get a token for. Default: 'AzureCloud`.

  `appOnly`: Optional. Specify `appOnly` to use make to use a client credentials flow to obtain a token. `aadV2ClientSecret` and `aadV2AppUri`must be provided as REST Client environment variables. `aadV2ClientId`, `aadV2TenantId` and `aadV2Cloud` may also be optionally provided via the environment. `aadV2ClientId` in environment will only be used for `appOnly` calls.

  `scopes:<scope[,]>`: Optional. Comma delimited list of scopes that must have consent to allow the call to be successful. Not applicable for `appOnly` calls. `aadV2Scopes` may optionally be provided via the environment.

  `tenantId:<domain|tenantId>`: Optional. Domain or tenant id for the tenant to sign in to. (`common` to determine tenant from sign in).

  `clientId:<clientid>`: Optional. Identifier of the application registration to use to obtain the token. Default uses an application registration created specifically for this plugin.

- `{{$oidcAccessToken [new] clientId:<id> authorizeEndpoint:<url> tokenEndpoint:<url> [scopes:<scope[,scope]>] [audience:<audience>] [callbackPort:<port>] [callbackDomain:<host>]}}`: Signs in to an OpenID Connect provider in the browser and adds the access token. The parameters go in any order; see [OpenID Connect](authentication.md#openid-connect).
- `{{$guid}}`: Add a RFC 4122 v4 UUID
- `{{$processEnv [%]envVarName}}`: Allows the resolution of a local machine environment variable to a string value. A typical use case is for secret keys that you don't want to commit to source control.
  For example: Define a shell environment variable in `.bashrc` or similar on windows

  ```bash
  export DEVSECRET="XlII3JUaEZldVg="
  export PRODSECRET="qMTkleUgjclRoRmV1WA=="
  export USERNAME="sameUsernameInDevAndProd"
  ```

  and with extension setting environment variables.

  ```json
  "rest-client.environmentVariables": {
      "$shared": {
          "version": "v1"
      },
      "local": {
          "version": "v2",
          "host": "localhost",
          "secretKey": "DEVSECRET"
      },
      "production": {
          "host": "example.com",
          "secretKey" : "PRODSECRET"
      }
  }
  ```

  You can refer directly to the key (e.g. `PRODSECRET`) in the script, for example if running in the production environment

  ```http
  # Lookup PRODSECRET from local machine environment
  GET https://{{host}}/{{version}}/values/item1?user={{$processEnv USERNAME}}
  Authorization: {{$processEnv PRODSECRET}}
  ```

  or, it can be rewritten to indirectly refer to the key using an extension environment setting (e.g. `%secretKey`) to be environment independent using the optional `%` modifier.

  ```http
  # Use secretKey from extension environment settings to determine which local machine environment variable to use
  GET https://{{host}}/{{version}}/values/item1?user={{$processEnv USERNAME}}
  Authorization: {{$processEnv %secretKey}}
  ```

  `envVarName`: Mandatory. Specifies the local machine environment variable

  `%`: Optional. If specified, treats envVarName as an extension setting environment variable, and uses the value of that for the lookup.

- `{{$dotenv [%]variableName}}`: Returns the environment value stored in the [`.env`](https://github.com/motdotla/dotenv) file which exists in the same directory of your `.http` file.
- `{{$randomInt min max}}`: Returns a random integer between min (included) and max (excluded)
- `{{$timestamp [offset option]}}`: Add UTC timestamp of now. You can even specify any date time based on current time in the format `{{$timestamp number option}}`, e.g., to represent 3 hours ago, simply `{{$timestamp -3 h}}`; to represent the day after tomorrow, simply `{{$timestamp 2 d}}`.
- `{{$datetime rfc1123|iso8601|"custom format"|'custom format' [offset option]}}`: Add a datetime string in either _ISO8601_, _RFC1123_ or a custom display format. You can even specify a date time relative to the current date similar to `timestamp` like: `{{$datetime iso8601 1 y}}` to represent a year later in _ISO8601_ format. If specifying a custom format, wrap it in single or double quotes like: `{{$datetime "DD-MM-YYYY" 1 y}}`. The date is formatted using Day.js, read [here](https://day.js.org/docs/en/get-set/get#list-of-all-available-units) for information on format strings.
- `{{$localDatetime rfc1123|iso8601|"custom format"|'custom format' [offset option]}}`: Similar to `$datetime` except that `$localDatetime` returns a time string in your local time zone.

The offset options you can specify in `timestamp` and `datetime` are:

| Option | Description |
| ------ | ----------- |
| y      | Year        |
| M      | Month       |
| w      | Week        |
| d      | Day         |
| h      | Hour        |
| m      | Minute      |
| s      | Second      |
| ms     | Millisecond |

Below is a example using system variables:

```http
POST https://api.example.com/comments HTTP/1.1
Content-Type: application/xml
Date: {{$datetime rfc1123}}

{
    "user_name": "{{$dotenv USERNAME}}",
    "request_id": "{{$guid}}",
    "updated_at": "{{$timestamp}}",
    "created_at": "{{$timestamp -1 d}}",
    "review_count": "{{$randomInt 5 200}}",
    "custom_date": "{{$datetime 'YYYY-MM-DD'}}",
    "local_custom_date": "{{$localDatetime 'YYYY-MM-DD'}}"
}
```

`{{$secret NAME}}` reads the editor's encrypted secret storage — the file never contains the value, so it can be committed whole. `{{$uuid}}`, `{{$isoTimestamp}}` and `{{$random.integer(1,10)}}` work as in IntelliJ.

`{{$faker internet.email}}` calls any [Faker](https://fakerjs.dev) method, with its arguments after the path (`{{$faker string.alphanumeric 12}}`). Typing `{{$faker ` completes the methods a `.http` line can actually call, each with Faker's description and examples; deprecated ones and those needing an object or returning an object or an array are left out. A date is sent in ISO form (`2021-12-03T05:40:44.408Z`).

A method typed by hand that returns an object is sent as JSON on one line: `{{$faker science.chemicalElement}}` gives `{"symbol":"H","name":"Hydrogen","atomicNumber":1}`. In a JSON body it is written without quotes around it, `{"element": {{$faker science.chemicalElement}}}`; with quotes the body is no longer valid JSON. A list of plain values is sent with commas between them: `{{$faker location.nearbyGPSCoordinate}}` gives `-49.3647,-42.8772`.

{% endraw %}
