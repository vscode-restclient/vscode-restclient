---
title: GitHub Action
parent: Tools
nav_order: 3
---
{% raw %}

# GitHub Action

In GitHub Actions:

<!-- x-release-please-start-version -->
```yaml
- uses: vscode-restclient/vscode-restclient@v3.0.2
  with:
    file: api/smoke.http
    env: staging
    junit: restclient.xml
  env:
    RESTCLIENT_SECRET_API_KEY: ${{ secrets.API_KEY }}
```
<!-- x-release-please-end -->

On a self-hosted runner the Action needs version 2.327.1 or later of the runner, which runs the actions it uses on Node 24. GitHub's own runners have it.

{% endraw %}
