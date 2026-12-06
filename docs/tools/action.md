---
title: GitHub Action
parent: Tools
nav_order: 3
---
{% raw %}

# GitHub Action

In GitHub Actions:

```yaml
- uses: vscode-restclient/vscode-restclient@v2.4.0
  with:
    file: api/smoke.http
    env: staging
    junit: restclient.xml
  env:
    RESTCLIENT_SECRET_API_KEY: ${{ secrets.API_KEY }}
```

{% endraw %}
