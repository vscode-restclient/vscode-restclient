---
title: Running requests
parent: User guide
nav_order: 2
---

# Running requests

## Sending a request

To send a prepared request, you have several options. The easiest way is to click the `Send Request` link above the request. This link will appear automatically if the file's language mode is set to `HTTP`. You can also use the shortcut `Ctrl+Alt+R`(`Cmd+Alt+R` for macOS), right-click in the editor and select `Send Request` from the context menu, or press `F1` and select/type `Rest Client: Send Request`.

The response will be previewed in a separate webview panel inside Visual Studio Code. If you prefer to use the full power of searching, selecting, or manipulating in Visual Studio Code, you can preview the response in an untitled document by setting `rest-client.previewResponseInUntitledDocument` to `true`.

When you issue a request, a waiting spin icon will appear in the status bar until the response is received. You can click the spin icon to cancel the request. Once the response is received, the waiting icon will be replaced with the total duration and response size. By hovering over the total duration in the status bar, you can view a breakdown of the response time, including details on _Socket_, _DNS_, _TCP_, _First Byte_ and _Download_. By hovering over the response size displayed in the status bar, you can view a breakdown of the response size details for both the _headers_ and _body_.

> The shortcuts in the REST Client Extension can be accessed exclusively when using the file language modes `http` and `plaintext`.

## Copy Request As cURL

If you need to quickly obtain the curl format of an HTTP request and save it to your clipboard, you can use a handy shortcut. Simply hit `F1` and select/type `Rest Client: Copy Request As cURL`. Alternatively, you can right-click in the editor and select `Copy Request As cURL.`

The command is written for `bash` or `zsh` (Git Bash on Windows), not for `sh`, cmd or PowerShell. It carries what the `.http` file says as *Send Request* sends it: the body with its line breaks, a file given with `<` as `--data-binary @file`, the credentials of `Basic` encoded. A JSON document is copied in one line. On Windows, a body that is not JSON may go before the command, as `printf '%s' '…' | curl …`: as an argument of curl it would arrive changed. A command in that form cannot be pasted back in a `.http` file.

What is not in the command:

- **The cookies remembered** from earlier responses. Only those of a `Cookie` header of the request are.
- **What the settings say about the connection**: redirects, which *Send Request* follows (add `--location`), the proxy, client certificates, and self-signed certificates, which it accepts (add `--insecure`).
- **The signature of `Digest`, `AWS` and `COGNITO` credentials**, made for each request when it is sent. Their header is copied as you wrote it, and the server will not take it.

Some requests give an error instead of a command: when the host is a variable that is not resolved, when the address is not `http` or `https`, and when a body that is not text is not a single file, such as a multipart with an image in it.

## Cancel Request

If you want to cancel a processing request, click the waiting spin icon or use shortcut `Ctrl+Alt+K`(`Cmd+Alt+K` for macOS), or press `F1` and then select/type `Rest Client: Cancel Request`.

## Rerun Last Request

Sometimes you may want to refresh the API response, now you could do it simply using shortcut `Ctrl+Alt+L`(`Cmd+Alt+L` for macOS), or press `F1` and then select/type `Rest Client: Rerun Last Request` to rerun the last request.

## Request History

![request-history](https://raw.githubusercontent.com/Huachao/vscode-restclient/master/images/request-history.png)
Every time you send an http request, the request details, including method, url, headers, and body, are saved into a file for future reference. To access this content, you can use the shortcut `Ctrl+Alt+H`(`Cmd+Alt+H` for macOS), or press `F1` and then select/type `Rest Client: Request History`. This will allow you to view the last **50** request items in time reversing order, displaying the method, url, and request time for each one. After specified request history item is selected, the request details would be displayed in a temp file, you can view the request details or follow previous step to trigger the request again.

What is kept is what was sent: the whole address, the headers, default headers included, and the body, all with their variables already replaced by their values. That includes any secret among them, such as a token in `Authorization` or a password in the body or in the variables of a GraphQL request. A [GraphQL request](requests.md) opens again with its `X-Request-Type` header and its variables. A `< file` line is kept as that line, not as the contents of the file, and the request opens in a temporary folder, so a path relative to the file the request was written in is no longer found. Comments and `# @` directives are not kept.

You can also clear request history by pressing `F1` and then selecting/typing `Rest Client: Clear Request History`.

## Save Full Response

![Save Response](https://raw.githubusercontent.com/Huachao/vscode-restclient/master/images/response.gif)
In the upper right corner of the response preview tab, we add a new icon to save the latest response to local file system. After you click the `Save Full Response` icon, it will prompt the window with the saved response file path. You can click the `Open` button to open the saved response file in current workspace or click `Copy Path` to copy the saved response path to clipboard.

## Save Response Body

Another icon in the upper right corner of the response preview tab is the `Save Response Body` button, it will only save the response body **ONLY** to local file system. The extension of saved file is set according to the response `MIME` type, like if the `Content-Type` value in response header is `application/json`, the saved file will have extension `.json`. You can also overwrite the `MIME` type and extension mapping according to your requirement with the `rest-client.mimeAndFileExtensionMapping` setting.

```json
"rest-client.mimeAndFileExtensionMapping": {
    "application/atom+xml": "xml"
}
```

## Fold and Unfold Response Body

In the response webview panel, there are two options `Fold Response` and `Unfold Response` after clicking the `More Actions...` button. Sometimes you may want to fold or unfold the whole response body, these options provide a straightforward way to achieve this.

## Generate Code Snippet

![Generate Code Snippet](https://raw.githubusercontent.com/Huachao/vscode-restclient/master/images/code-snippet.gif)
Once you’ve finalized your request in REST Client extension, you might want to make the same request from your source code. We allow you to generate snippets of code in various languages and libraries that will help you achieve this. Once you prepared a request as previously, use shortcut `Ctrl+Alt+C`(`Cmd+Alt+C` for macOS), or right-click in the editor and then select `Generate Code Snippet` in the menu, or press `F1` and then select/type `Rest Client: Generate Code Snippet`, it will pop up the language pick list, as well as library list. After you selected the code snippet language/library you want, the generated code snippet will be previewed in a separate panel of Visual Studio Code, you can click the `Copy Code Snippet` icon in the tab title to copy it to clipboard.

## Customize Response Preview

REST Client Extension adds the ability to control the font family, size and weight used in the response preview.

By default, REST Client Extension only previews the full response in preview panel(_status line_, _headers_ and _body_). You can control which part should be previewed via the `rest-client.previewOption` setting:

| Option   | Description                                                      |
| -------- | ---------------------------------------------------------------- |
| full     | Default. Full response is previewed                              |
| headers  | Only the response headers(including _status line_) are previewed |
| body     | Only the response body is previewed                              |
| exchange | Preview the whole HTTP exchange(request and response)            |
