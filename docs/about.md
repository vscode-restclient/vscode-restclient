---
title: About
nav_order: 5
---

# About

## Why this fork exists

The original is not broken; it is parked. Its repository has **529 open issues and 61 pull requests** that nobody merges, and the reason is concrete: the project had **zero tests**. Merging sixty-one patches from strangers without a safety net is a coin flip, so nobody did it for four years.

So the first thing this fork shipped was not a feature. It was the net.

|                                    | Original             | REST Client CE                                         |
| ---------------------------------- | -------------------- | ------------------------------------------------------ |
| Tests                              | 0                    | **<!-- tests:total -->300<!-- /tests -->** (<!-- tests:unit -->200<!-- /tests --> unit, <!-- tests:integration -->100<!-- /tests --> integration against a real server) |
| Vulnerabilities in production deps | 75 (6 critical)      | **0**                                                  |
| Packages                           | 1,487                | **400**                                                |
| Telemetry                          | Application Insights | **none**                                               |

`aws-amplify` — the whole AWS SDK, GraphQL, DataStore, ML predictions and all — was being pulled in for a Cognito login. It is now sixty lines that talk to Cognito over HTTP: **1,088 packages gone**.

AWS Cognito has been supported since 0.24 but was never listed in the original README. It is documented now, in [Authentication](guide/authentication.md#aws-cognito), because it still works: the only thing that changed is that the request no longer pulls in the whole AWS SDK.

## What you get on top

Three bugs its users had been reporting for years are fixed: the response not showing up **in Cursor**, a re-sent request carrying mangled headers, and a JSONPath with several matches quietly returning just the first one. Two other pull requests were **rejected** after testing them: one that claimed to fix IPv6 and broke `localhost` instead, and the most upvoted of the lot — it ran shell commands straight from the `.http` file.

Then the things the original's users have been asking for since 2018, each with the votes to prove it.

- **The JetBrains format, complete** (+235 votes): [environment files](guide/environments.md#jetbrains-environment-files), [`import` and `run`](guide/requests.md#import-and-run), [variables](guide/variables.md#system-variables).
- **Run every request in a file, in order** (+62): the [terminal runner](tools/runner.md).
- **Assertions written in the file** (+59): [`# @assert`](guide/directives.md#assertions).
- **Streaming** (+72): [SSE and WebSocket](guide/requests.md#streaming-and-websocket).
- **The runner, everywhere** (+44): the [terminal runner](tools/runner.md) and the [GitHub Action](tools/action.md).
- **The HTTP client your agents can use**: the [MCP server](tools/mcp.md).

---

Argalla · Tecniart Galicia, S.L.
