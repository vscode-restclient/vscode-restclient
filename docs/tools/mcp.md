---
title: MCP server
parent: Tools
nav_order: 2
---

# MCP server

In VS Code, `#restclient` lists the requests of a file and sends one by name from Copilot Chat or any other language-model participant — sending asks you first, and files outside the workspace are refused. On VS Code 1.101+ the extension also announces its MCP server to agent mode, with nothing to configure.

Outside the editor, `restclient mcp` is an MCP server over stdio for Claude Code, Cursor or anything else that speaks MCP: `list_requests`, `send_request`, `run_http_file`. It only reads files under the root it was started with and never writes to disk.

```json
{
  "mcpServers": {
    "restclient": {
      "command": "npx",
      "args": ["-y", "@vscode-restclient/cli", "mcp", "--root", "."]
    }
  }
}
```
