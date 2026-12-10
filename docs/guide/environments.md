---
title: Environments
parent: User guide
nav_order: 4
---
{% raw %}

# Environments

Environments give you the ability to customize requests using variables, and you can easily switch environment without changing requests in `http` file. A common usage is having different configurations for different web service environments, like devbox, sandbox, and production. We also support the **shared** environment(identified by special environment name _$shared_) to provide a set of variables that are available in all environments. And you can define the same name variable in your specified environment to overwrite the value in shared environment. Currently, active environment's name is displayed at the right bottom of `Visual Studio Code`, when you click it, you can switch environment in the pop-up list. And you can also switch environment using shortcut `Ctrl+Alt+E`(`Cmd+Alt+E` for macOS), or press `F1` and then select/type `Rest Client: Switch Environment`.

If you **DO NOT** want to use any environment, you can choose `No Environment` in the environment list. Notice that if you select `No Environment`, variables defined in shared environment are still available.

## Where an environment is defined

| Place | Who sees it |
| --- | --- |
| `rest-client.environmentVariables` in your user settings | every project you open |
| the same setting in the project's `.vscode/settings.json` | that project |
| `http-client.env.json` in the project | that project, and whoever clones it |

The first two are the setting described in [Environment Variables](#environment-variables); the third is a file of the project, described in [JetBrains environment files](#jetbrains-environment-files). They add up: the list of environments shows the ones from all three.

The file `.rest-client/environment.json` that appears in a project with `"rest-client.dataLocation": "workspace"` is none of them. The extension writes it, with the name of the environment selected in the editor, for [the terminal runner](../tools/runner.md) to use the same one; what you write in it is replaced. `rest-client.dataLocation` says where the history, the cookies and the saved responses are kept, not where variables are defined.

## Environment Variables

For environment variables, each environment comprises a set of key value pairs defined in setting file, key and value are variable name and value respectively. Only variables defined in selected environment and shared environment are available to you. You can also reference the variables in shared environment with `{{$shared variableName}}` syntax in your active environment. Below is a sample piece of setting file for custom environments and environment level variables:

```json
"rest-client.environmentVariables": {
    "$shared": {
        "version": "v1",
        "prodToken": "foo",
        "nonProdToken": "bar"
    },
    "local": {
        "version": "v2",
        "host": "localhost",
        "token": "{{$shared nonProdToken}}",
        "secretKey": "devSecret"
    },
    "production": {
        "host": "example.com",
        "token": "{{$shared prodToken}}",
        "secretKey" : "prodSecret"
    }
}
```

A sample usage in `http` file for above environment variables is listed below, note that if you switch to _local_ environment, the `version` would be _v2_, if you change to _production_ environment, the `version` would be _v1_ which is inherited from the _$shared_ environment:

```http
GET https://{{host}}/api/{{version}}comments/1 HTTP/1.1
Authorization: {{token}}
```

## JetBrains environment files

Environments live next to the file, in `http-client.env.json` (shared) and `http-client.private.env.json` (yours, in `.gitignore`, wins).

Each key is an environment, and its value the variables of that environment:

```json
{
    "dev": {
        "host": "localhost:3000",
        "token": "dev-token"
    },
    "prod": {
        "host": "api.example.com"
    }
}
```

- **Where the file goes.** In the folder of the `.http` file or in any folder above it, up to the workspace folder. The search stops at the first folder that has either of the two files: one at the root of the project serves every `.http` file below it, and a folder with its own file uses that one instead, not both.
- **The private file.** `http-client.private.env.json` has the same shape and sits in the same folder. For a variable that is in both, the private one wins, so the shared file can go to git with the names and the private one keeps the keys.
- **Choosing one.** The environments of the file are in the same list as the ones of the settings, marked *from http-client.env.json*. With `No Environment` selected nothing from the file is used.
- **With the settings.** When the selected environment is also in `rest-client.environmentVariables`, both apply, and for a variable that is in both the file wins. The `$shared` environment of the settings still applies underneath.
- **Values that are not text.** A number or a boolean is used as it is written; an object or a list, as JSON on one line.
- **A file that does not parse.** A warning says so and the request goes on with what could be read.

The terminal runner reads the same files: `--env dev` takes `dev` from them.

With `"rest-client.showEnvironmentInCodeLensTitle": true`, the link above each request names the environment it will go to (*Send Request on prod*), in `.http` files and in Markdown alike.

{% endraw %}
