---
title: Settings
parent: User guide
nav_order: 8
---
{% raw %}

# Settings

- `rest-client.followredirect`: Follow HTTP 3xx responses as redirects. (Default is **true**)
- `rest-client.defaultHeaders`: If particular headers are omitted in request header, these will be added as headers for each request. (Default is `{ "User-Agent": "vscode-restclient", "Accept-Encoding": "gzip" }`)
- `rest-client.timeoutinmilliseconds`: Timeout in milliseconds. 0 for infinity. (Default is **0**)
- `rest-client.showResponseInDifferentTab`: Show response in different tab. (Default is **false**)
- `rest-client.requestNameAsResponseTabTitle`: Show request name as the response tab title. Only valid when using html view, if no request name is specified defaults to "Response". (Default is **false**)
- `rest-client.rememberCookiesForSubsequentRequests`: Save cookies from `Set-Cookie` header in response and use for subsequent requests. (Default is **true**)
- `rest-client.dataLocation`: Where request history, cookies and saved responses are kept: `home` is `~/.rest-client` (or `VSC_REST_CLIENT_HOME`), shared by every window; `workspace` is a `.rest-client/` folder in the workspace folder of the `.http` file, created with a `.gitignore` that keeps it out of git, where the selected environment is also left for the terminal runner (and removed from the open folders when you switch to another value; the runner always says which file it used); `shared` is the folder VS Code keeps for the extension's data. Switching moves nothing: the old folder stays, so switching back brings your history back. The selected environment is kept per window in all three. (Default is **home**)
- `rest-client.excludeHostsForProxy`: Excluded hosts when using proxy settings. (Default is **[]**)
- `rest-client.fontSize`: Controls the font size in pixels used in the response preview. (Default is **13**)
- `rest-client.fontFamily`: Controls the font family used in the response preview. (Default is **Menlo, Monaco, Consolas, "Droid Sans Mono", "Courier New", monospace, "Droid Sans Fallback"**)
- `rest-client.fontWeight`: Controls the font weight used in the response preview. (Default is **normal**)
- `rest-client.environmentVariables`: Sets the environments and custom variables belongs to it (e.g., `{"production": {"host": "api.example.com"}, "sandbox":{"host":"sandbox.api.example.com"}}`). (Default is **{}**)
- `rest-client.mimeAndFileExtensionMapping`: Sets the custom mapping of mime type and file extension of saved response body. (Default is **{}**)
- `rest-client.previewResponseInUntitledDocument`: Preview response in untitled document if set to true, otherwise displayed in html view. (Default is **false**)
- `rest-client.certificates`: Certificate paths for case-insensitive host keys, supporting `*.`, `**.` and `:*`. Paths can be absolute or relative to the workspace or current HTTP file. See [SSL Client Certificates](authentication.md#ssl-client-certificates) for precedence and conflict handling. (Default is **{}**)
- `rest-client.oidcScopes`: Scopes asked for when `{{$oidcAccessToken}}` signs in, added to what the variable itself asks for. (Default is **[]**)
- `rest-client.oidcCertificates`: Certificates for the local server that receives the OIDC callback, by the `callbackDomain` given in the variable. The keys are case-insensitive and accept `*.` and `**.`, as in `rest-client.certificates`. Without one for that domain, the server is plain HTTP. (Default is **{}**)
- `rest-client.suppressResponseBodyContentTypeValidationWarning`: Suppress response body content type validation. (Default is **false**)
- `rest-client.previewOption`: Response preview output option. Option details is described in [Customize Response Preview](running.md#customize-response-preview). (Default is **full**)
- `rest-client.disableHighlightResponseBodyForLargeResponse`: Controls whether to highlight response body for response whose size is larger than limit specified by `rest-client.largeResponseBodySizeLimitInMB`. (Default is **true**)
- `rest-client.disableAddingHrefLinkForLargeResponse`: Controls whether to add href link in previewed response for response whose size is larger than limit specified by `rest-client.largeResponseBodySizeLimitInMB`. (Default is **true**)
- `rest-client.largeResponseBodySizeLimitInMB`: Set the response body size threshold of MB to identify whether a response is a so-called 'large response', only used when `rest-client.disableHighlightResponseBodyForLargeResponse` and/or `rest-client.disableAddingHrefLinkForLargeResponse` is set to true. (Default is **5**)
- `rest-client.previewColumn`: Response preview column option. 'current' for previewing in the column of current request file. 'beside' for previewing at the side of the current active column and the side direction depends on `workbench.editor.openSideBySideDirection` setting, either right or below the current editor column. (Default is **beside**)
- `rest-client.previewResponsePanelTakeFocus`: Preview response panel will take focus after receiving response. (Default is **True**)
- `rest-client.formParamEncodingStrategy`: Form param encoding strategy for request body of _x-www-form-urlencoded_. `automatic` for detecting encoding or not automatically and do the encoding job if necessary. `never` for treating provided request body as is, no encoding job will be applied. `always` for only use for the scenario that `automatic` option not working properly, e.g., some special characters(`+`) are not encoded correctly. (Default is **automatic**)
- `rest-client.addRequestBodyLineIndentationAroundBrackets`: Add line indentation around brackets(`{}`, `<>`, `[]`) in request body when pressing enter. (Default is **true**)
- `rest-client.decodeEscapedUnicodeCharacters`: Decode escaped unicode characters in response body. (Default is **false**)
- `rest-client.logLevel`: The verbosity of logging in the REST output panel. (Default is **error**)
- `rest-client.enableSendRequestCodeLens`: Enable/disable sending request CodeLens in request file. (Default is **true**)
- `rest-client.showEnvironmentInCodeLensTitle`: Show the selected environment in the Send Request CodeLens (_Send Request on dev_), in `.http` files and in Markdown. (Default is **false**)
- `rest-client.enableCustomVariableReferencesCodeLens`: Enable/disable custom variable references CodeLens in request file. (Default is **true**)
- `rest-client.useContentDispositionFilename`: Use `filename=` from `'content-disposition'` header (if available), to determine output file name, when saving response body. (Default is **true**)

Rest Client extension respects the proxy settings made for Visual Studio Code (`http.proxy` and `http.proxyStrictSSL`). Only HTTP and HTTPS proxies are supported.

{% endraw %}
