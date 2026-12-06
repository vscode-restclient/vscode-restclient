---
title: Terminal runner
parent: Tools
nav_order: 1
---

# Terminal runner

```console
$ npx @vscode-restclient/cli api.http --env dev --secret API_KEY=… --junit report.xml
  ok   login                200  184 ms
  ok   invoices             200    9 ms

2 requests, all green
```

Exit code 0 when every assertion passes, 1 when one fails, `--json` for machines, `--junit` for the test dashboards of GitHub and GitLab. Pasted `curl` commands and multipart bodies with `< file` work in the runner too.

Without `--env`, the runner (and the MCP server) uses the environment selected in the editor when the editor keeps its data in the project (`"rest-client.dataLocation": "workspace"`), and says so on stderr. Otherwise, and in CI, the environment is whatever `--env` says.

![The same file run from the integrated terminal](https://raw.githubusercontent.com/vscode-restclient/vscode-restclient/master/media/shots/04-runner.png)
