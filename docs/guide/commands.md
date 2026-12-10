---
title: Commands
parent: User guide
nav_order: 9
---

{% raw %}

# Commands

The commands are in the Command Palette (`F1`), under the *Rest Client* category. Eight of them are offered there only while their panel has the focus: those marked *in the response panel*, *HTML Preview* and *Raw* (for an HTML response), and *Copy Code Snippet* (in the snippet's panel). The shortcuts work in files whose language mode is `http` or `plaintext`, except *Switch Environment* and *View Request History*, which work anywhere; *Rerun Last Request* also works from the response.

| Command | Shortcut (Windows, Linux / macOS) | What it does |
|---|---|---|
| Send Request (`rest-client.request`) | `Ctrl+Alt+R` / `Cmd+Alt+R` | Sends the request under the cursor, or the selected text. See [Sending a request](running.md#sending-a-request). |
| Rerun Last Request (`rest-client.rerun-last-request`) | `Ctrl+Alt+L` / `Cmd+Alt+L` | Sends the last request again. See [Rerun Last Request](running.md#rerun-last-request). |
| Cancel Request (`rest-client.cancel-request`) | `Ctrl+Alt+K` / `Cmd+Alt+K` | Cancels the request being sent. See [Cancel Request](running.md#cancel-request). |
| Switch Environment (`rest-client.switch-environment`) | `Ctrl+Alt+E` / `Cmd+Alt+E` | Picks the environment whose variables the requests use. See [Environments](environments.md). |
| View Request History (`rest-client.history`) | `Ctrl+Alt+H` / `Cmd+Alt+H` | Lists the last 50 requests sent. See [Request History](running.md#request-history). |
| Clear Request History (`rest-client.clear-history`) | | Empties the history. |
| Generate Code Snippet (`rest-client.generate-codesnippet`) | `Ctrl+Alt+C` / `Cmd+Alt+C` | Turns the request into code for a language and library you pick. See [Generate Code Snippet](running.md#generate-code-snippet). |
| Copy Code Snippet (`rest-client.copy-codesnippet`) | | Copies the generated snippet; in the snippet's panel. |
| Copy Request As cURL (`rest-client.copy-request-as-curl`) | | Copies the request as a `curl` command. See [Copy Request As cURL](running.md#copy-request-as-curl). |
| Save Full Response (`rest-client.save-response`) | | Saves the response, status line and headers included, to a file; in the response panel. See [Save Full Response](running.md#save-full-response). |
| Save Response Body (`rest-client.save-response-body`) | | Saves only the body, with an extension taken from its MIME type; in the response panel. See [Save Response Body](running.md#save-response-body). |
| Copy Response Body (`rest-client.copy-response-body`) | | Copies the body of the response; in the response panel. |
| Fold Response (`rest-client.fold-response`) | | Folds the body of the response; in the response panel. See [Fold and Unfold Response Body](running.md#fold-and-unfold-response-body). |
| Unfold Response (`rest-client.unfold-response`) | | Unfolds it again; in the response panel. |
| HTML Preview (`rest-client.preview-html-response-body`) | | Shows an HTML response rendered; for an HTML response. |
| Raw (`rest-client.show-raw-response`) | | Shows an HTML response as its source again; for an HTML response. |
| Clear cookies (`rest-client.clear-cookies`) | | Forgets the cookies kept for the requests that follow (see the setting `rest-client.rememberCookiesForSubsequentRequests`). |
| Import from file (`rest-client.import-swagger`) | | Turns an OpenAPI 3 file (YAML or JSON) into requests, in a new untitled document in `http` mode, to save where you like. The server comes from `servers[0].url`, which a Swagger 2.0 file does not have. Files imported before can be picked again from the list. |
| Set a secret (for {{$secret NAME}}) (`rest-client.set-secret`) | | Stores a value in the editor's encrypted secret storage for `{{$secret NAME}}`. See [System Variables](variables.md#system-variables). |
| Delete a stored secret (`rest-client.delete-secret`) | | Removes one of those values. |

{% endraw %}
