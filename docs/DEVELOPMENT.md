# Development guide

How the pieces of this repository fit together, what the battery checks and
why, and what to touch when you change something. It complements
[CONTRIBUTING.md](../CONTRIBUTING.md), which covers PR titles and releases.

## Four products from one source tree

The same `src/` produces four things, and the whole architecture follows from
that:

| Product | Entry point | Built by | Ships as |
| --- | --- | --- | --- |
| The VS Code extension | `src/extension.ts` | webpack (`npm run build`) → `dist/extension.js` | the `.vsix` on the Marketplace and Open VSX |
| The terminal runner | `src/cli/index.ts` | webpack → `dist/cli.js` (bundled, single file) and `tsc -p tsconfig.cli.json` → `dist-cli/` (for the tests) | `npm/` → `@vscode-restclient/cli` on npm, and inside the `.vsix` as `dist/cli.js` |
| The MCP server | `src/cli/mcp.ts` (`restclient mcp --root folder`) | same as the runner | part of the runner; the editor launches it (`src/utils/lmTools.ts`) |
| The GitHub Action | `action.yml` | nothing to build | downloads `restclient.js` from the release |

Everything in `src/core/` and `src/cli/` runs **outside the editor**, in a
plain Node process, in CI and in agents. That gives the one rule that most of
the audit exists to defend:

> **`src/core/`, `src/cli/` and `src/utils/httpClient.ts` never import
> `vscode` at module level.** Not directly and not through anything they
> import. `import type` is fine (it disappears on compile). A lazy
> `require('vscode')` inside a function that only the editor calls is fine
> too; `httpClient.ts` does exactly that to pick the editor's environment.

The runner is also what the editor's *Run all requests*, assertions, `import`
/ `run`, JetBrains environments, SSE and WebSocket use, so the editor and the
terminal cannot drift apart: they execute the same code. `scripts/track-vscode.mjs`
follows every import from a core file and reports the full path to any
`vscode` import, and the audit runs it on each of them. `tsconfig.cli.json`
compiles only `src/cli/**` and `src/core/**`, which is a second fence: a core
file that reaches into `src/controllers/` fails to compile for the runner.

### Map of the repository

```
src/
  extension.ts            activation, commands, providers (editor only)
  controllers/            the editor's request/response controllers (editor only)
  providers/, views/      language features and the response webview (editor only)
  utils/                  shared helpers; httpClient.ts is shared with the runner
  utils/auth/             Basic, Digest, AWS SigV4, Cognito, client certificates
  core/                   sequence, assertions, imports, environments, SSE, WebSocket, JUnit
  cli/                    the runner (index.ts), the MCP server (mcp.ts), a minimal parser and settings
  test/unit/              mocha, plain Node (out-test/)
  test/integration/       mocha inside a real VS Code (@vscode/test-electron)
  test/localServers.ts    HTTP/HTTPS/mTLS test servers shared by both suites
webview/                  the response panel's JavaScript (not type-checked; see the contract below)
scripts/                  audit, e2e tests, notices, l10n check, demo, triage of the original's PRs
docs/                     the documentation site (Jekyll, built by Pages), this file, triage results
npm/                      package.json of the npm package (just the runner)
action.yml                the GitHub Action
l10n/, package.nls*.json  English and Spanish strings
```

## The battery

`npm run check` is what CI runs, in one command:

| Step | What it proves |
| --- | --- |
| `tsc --noEmit` | the extension compiles |
| `test:unit` | <!-- tests:unit -->226<!-- /tests --> unit tests in plain Node |
| `build:cli` + `test:cli` | the runner compiles on its own and passes its end-to-end test (a real server, a chained `.http`, assertions, exit code) |
| `test:mcp` | the MCP server, driven over stdio the way an agent does |
| `test:l10n` | both languages complete, nothing extra |
| `build` | the production bundles |
| `audit` | more than 100 checks, grouped below |
| `test:vsix` | packages the `.vsix`, installs it in a clean VS Code (in Spanish) and exercises it: the only test that sees what reaches the user |

`npm run test:integration` runs the <!-- tests:integration -->154<!-- /tests --> integration tests inside a real VS Code
against `scripts/test-server.cjs`. It is separate because it takes a few
minutes and needs a display (CI uses `xvfb-run` on Linux). The runner points
the extension's state (`VSC_REST_CLIENT_HOME`) at a folder of the run, so the
suite never touches the real `~/.rest-client`.

Two variables narrow or move a run. `RC_TEST_ONLY=send` runs only the test
files whose name contains that text. `RC_VSCODE_VERSION=1.81.0` runs the suite
on that VS Code instead of the latest stable one, which is how to see what
holds on the version `engines.vscode` declares.

CI runs all of that on Ubuntu, Windows and macOS with Node 22. macOS runners
are scarce: a job that shows *cancelled after 15 minutes* without starting
just needs a re-run.

One more job, *minimum VS Code*, runs the integration suite on the version
`engines.vscode` declares, read from `package.json`. That VS Code carries an
older Node, and three things are not there: the WebSocket of Node 22
(`WEBSOCKET` requests, from VS Code 1.101), the language model tools API, and
`localhost` reaching a server that listens only on IPv6 (from VS Code 1.90).
The tests of those skip themselves on what the runtime has, never on a version
number. On the latest VS Code nothing is skipped, and the suite enforces it:
without `RC_VSCODE_VERSION` a skipped test fails the run. A test that fails only in
that job has found something the declared minimum cannot do: either it is
fixed, or the test says what is missing and skips, or `engines.vscode` goes up.

**Before opening a PR**, run the exact sequence CI runs, from clean:

```sh
rm -rf out-test out dist dist-cli
npm ci
npm run build
npm run check
npm run test:integration
git status   # must be empty: the battery regenerates nothing it does not commit
```

Tests are named `P-nn · what it proves`. The number identifies a promise of
the plan, shared by the unit and integration suites; several `it`s may prove
the same promise, and a number is never reused for a different one.

## What the audit enforces

`scripts/audit.mjs` is the written-down version of the promises the project
makes. Every check carries a comment with the incident that motivated it; the
groups are:

- **Identity and credit.** The name is `restclient` under publisher
  `vscode-restclient`, the id the code announces matches the manifest, the
  Marketplace is asked whether the name and display name are free, the README
  names Huachao Mao and links the original repository, the MIT license and the
  2016 copyright notice are verbatim, and the manifest credits the original
  author.
- **Licensing.** `THIRD-PARTY-NOTICES.txt` is regenerated from the real
  production tree (`node scripts/generate-notices.mjs`) and checked with
  `--check`; every production package has a notice; no copyleft or unknown
  license.
- **Privacy.** No telemetry dependency, setting or code.
- **Dependencies.** `npm audit` on production dependencies, with a time limit
  and known exceptions that expire on their own when a fix appears; the
  abandoned packages (`aws-amplify`, `xmldom`) stay out.
- **The core does not depend on the editor.** The rule above, file by file,
  plus: the compiled runner contains no `controllers/`.
- **Resources exist and ship.** Every file the code asks for by path (webview
  css/js, icons) exists and is in the package; every command a document link
  invokes exists; the `{{$faker ` completion list
  (`src/utils/static/fakerPaths.json`) matches the installed Faker
  (`node scripts/generate-faker-paths.mjs --check`), and its lazy chunk
  `dist/faker-paths.js` is in the package.
- **The extension and the webview agree.** The two sides talk over
  `postMessage`, and `webview/main.js` is plain JavaScript nothing
  type-checks. The audit holds a `CONTRACT` of every message and its keys and
  checks both sides textually. A new message means a new line in `CONTRACT`.
- **The components agree on their contracts.** The editor launches the MCP
  server with `mcp --root`; the runner tests read `CLI_PATH` so the audit can
  point them at the published bundle; the test servers and their readers use
  the same JSON key for the port.
- **A header is found whatever its spelling.** The headers of a request or a
  response keep the spelling they were written or sent with (`Content-Type`
  from one server, `content-type` from the next), so views, controllers,
  providers and models have no `headers['Name']`, to read or to set: they
  read through `getHeader` of `src/utils/misc.ts`, or through `contentType`.
  The check looks for `headers[` followed by a quote, so a header reached
  another way (`responseHeaders['Name']`, `headers.Name`) is not seen.
- **Public API.** The 20 commands keep the `rest-client.` prefix (the exact
  list is frozen by `commandIds.test.ts`), the agent tools ask for
  confirmation and refuse files outside the workspace, the MCP server does not
  write to disk.
- **Release plumbing.** Every workflow that runs the audit builds first; the
  store tools (`@vscode/vsce`, `ovsx`) are pinned by version wherever `npx`
  invokes them; the npm package has the extension's version and is only the
  runner; the release attaches `restclient.js`. `engines.node`, in
  `package.json` and in `npm/package.json`, is the lowest Node `ci.yml`
  tests, and the release workflows and `action.yml` install one that it
  tests: the npm package once promised Node 18, which nothing ran on.
- **Packaging.** The `.vsix` ships the runner, the notices, both languages and
  the webview resources, and no `src/`, source maps, `docs/`, `scripts/`,
  `npm/` or `action.yml`.
- **A failure ends.** The end-to-end tests start their processes through
  `scripts/test-children.mjs`, which stops them when the test ends, whether
  it finished, threw or was stopped by a signal; the audit runs one of them
  with a runner that does not exist and expects it back at once, with the
  reason. A test that threw used to leave its test server running, and the
  audit waited on it until CI's own timeout. The commands of the audit also
  have a time limit, 5 minutes unless one sets its own: past it the audit
  stops waiting and counts a failure.
- **Promises are counted, not believed.** The number of tests in `README.md`,
  `README.es.md`, `docs/about.md` and this file must never
  exceed the `it(` calls that exist (a floor: a PR that adds tests leaves the
  docs alone, the release PR brings them to the exact count, see below). Each
  number is wrapped in `<!-- tests:total -->`, `<!-- tests:unit -->` or
  `<!-- tests:integration -->` and `<!-- /tests -->`, so the sentences around
  it can be reworded freely; `FILES` in `scripts/test-counts.mjs` lists the
  documents and the numbers each one states. "400 packages" and "no
  telemetry" must still be stated. Every setting of the manifest has its line
  on `docs/guide/settings.md`, and that page names no setting that is gone.
  The texts of `package.nls*.json` name no setting or command that does not
  exist.
- **The documentation site.** There is no `docs/.nojekyll`, which would make
  Pages serve `docs/` as plain files without running Jekyll (the CI build
  does not see it). The theme is pinned to a version; no page shows `{{…}}`
  outside `{% raw %}`, since Jekyll 3 reads pages as Liquid and empties it
  without an error; every command of `package.json` has its row on
  `docs/guide/commands.md`, and that page names no other; every page
  has a `title`; every `parent` names exactly one page (just-the-docs builds
  the navigation from front matter, and a wrong `parent` silently drops the
  page from it); every relative link between pages leads to a file the site
  publishes, whether written inline or as a reference definition: inside
  `docs/` (Pages publishes nothing else), not in `exclude` (a file or a
  folder), no part of its path starting with `_` or `.`, and not starting
  with `/`, which would miss the `/vscode-restclient` prefix. A link to a
  `.md` must be written plain: with a title, in angle brackets or with a
  space after the `(`, jekyll-relative-links leaves the `.md` in the page
  and the link is a 404. The
  `site` job of `ci.yml` builds the site the way Pages does, so a broken
  front matter or a Liquid error fails the pull request instead of the
  deployment.

### If you change X, the audit expects Y

| You | Then |
| --- | --- |
| add or bump a production dependency | `node scripts/generate-notices.mjs` and commit `THIRD-PARTY-NOTICES.txt` |
| add, rename or remove a command | `package.json`, both `package.nls*.json`, `commandIds.test.ts`, the count in the audit, and its row in `docs/guide/commands.md` |
| add, rename or remove a setting | its line in `docs/guide/settings.md`, and the descriptions in `package.nls*.json` that name it |
| add a test | nothing in the docs: after every push to `master`, the `test-counts` job of `release-please.yml` counts the tests there and writes the numbers on the release PR |
| remove tests | `npm run test-counts` if the docs now promise more than exist |
| change the Node that `ci.yml` tests | `engines.node` in `package.json` and in `npm/package.json`: the lowest version tested, written as `>=N`; a Node installed by a release workflow or by `action.yml` has to be one of the tested ones |
| add a `postMessage` between the extension and the webview | a line in `CONTRACT` in `scripts/audit.mjs` |
| read a header of a request or a response in a view, a controller, a provider or a model | `getHeader(headers, 'name')` or `contentType`, never `headers['Name']`: the spelling is whatever was sent. To set one, `hasHeader` or `removeHeader` first, for the same reason |
| add a file the webview or the manifest loads | its path in the resources list, and make sure `.vscodeignore` lets it ship |
| change the step that publishes to npm | the same step, word for word, in `release.yml` and in `release-please.yml`; it keeps a `npm publish` that takes no token file, has no `if:` or `continue-on-error:`, and has no `exit` at all, not even `exit 1` (to stop it, let a command fail or use `${VAR:?message}`) |
| merge a Dependabot PR that bumps an action | read the release notes of the new major; if it touches `action.yml`, the Action users run, rewrite its title to a `fix:` or `feat:` so that the changelog says it |
| add a user-facing string | `vscode.l10n.t()` in code with both `l10n/bundle*.json`; `%key%` in the manifest with both `package.nls*.json` |
| touch `src/core/`, `src/cli/` or `httpClient.ts` | no `vscode` import; run `node scripts/track-vscode.mjs <file>` |
| start a process in `test-cli.mjs` or `test-mcp.mjs` | `start` of `scripts/test-children.mjs`, not `spawn`: it must not be left running when the test fails |
| invoke `vsce` or `ovsx` in a workflow | pin the version |
| bump `@faker-js/faker` | `npm run generate:faker` and commit `src/utils/static/fakerPaths.json`, the `{{$faker ` completion list |
| add a page to the site | a `title`, a `parent` that is the `title` of one page, links to other pages as relative paths to their `.md`, and to pictures under `docs/`, never outside it; a file of `docs/` that is not a page goes in `exclude` of `docs/_config.yml` |
| change a setting's default for the runner | `src/cli/minimalSettings.ts`, which deliberately reads nothing from disk |

## Tests

- **Unit** (`src/test/unit/`): parsers, variables, assertions, imports,
  environments, the HTTP client against `localServers.ts`, the MCP server
  over `PassThrough` streams.
- **Integration** (`src/test/integration/suite/`): the extension inside VS
  Code: sending, streaming, assertions, environments, proxies, certificates
  and the frozen command ids. They drive the editor through
  `vscode.commands.executeCommand` and read the response document, so they
  test what the user sees.
- **End-to-end of the runner and the MCP server** (`scripts/test-cli.mjs`,
  `scripts/test-mcp.mjs`): the compiled artefact, as a child process. They
  start it, and their test server, with `start` of `scripts/test-children.mjs`
  instead of `spawn`.
- **The installed package** (`scripts/test-vsix.mjs`): catches what only
  shows up after installing (resources the manifest left out, half-renamed
  files).

A fix that a user reported gets a test that fails on the commit before the
fix; the PR says which one.

## Documentation

- `README.md` is the front page, shown by the Marketplace and in VS Code: a
  quick start, what is new since 0.25.1, migrating, credit. Its links are
  absolute, since the Marketplace renders it. It links Huachao Mao's original
  README, which describes 0.25.1 and keeps the old anchors; the audit checks
  that it names and links the original. `README.es.md` is its Spanish
  version (left out of the package: the Marketplace renders only
  `README.md`); the two link each other.
- `docs/HTTPKEEPER.md` (and `.es.md`) only say where their content went:
  the CHANGELOG, published READMEs and issues link to them. Why the fork
  exists, its figures and the votes are on `docs/about.md`, whose figures
  are checked by the audit.
- `docs/` is excluded from the package; it exists for the repository and the
  GitHub Pages site. The site is Jekyll with the just-the-docs theme
  (`docs/_config.yml`), built by Pages from `docs/` on `master`: English
  pages at the root, a translation in `docs/<language>/` with the same tree.
  To build it locally the way Pages does, run the image of
  `actions/jekyll-build-pages` (no `Gemfile` is kept).
- The `.http` syntax for what the fork adds, in short:
  - `import ./other.http` (bare or quoted path, relative to the file): the
    file's `@variables` and named requests become available.
  - `run #name`: runs the request with that `@name`, from this file or an
    imported one. `run #name (@var = value)` overrides are not supported yet.
  - `# @assert subject operator value` in the request's comments, with subjects
    `status`, `time`, `body`, `body.$.jsonpath`, `header.name` (or
    `headers.name`), `sse.count`, `ws.last`, and operators `==`, `!=`, `<`,
    `>`, `contains`, `matches`, `exists`. Implemented in
    `src/core/assertions.ts` and `src/core/imports.ts`.
  - `# @set name = response.body.$.path` (or `response.headers.Name`; the
    `response.` prefix is optional): keeps a value of the response for the
    requests that follow, with the subjects of `# @assert`. A captured value
    sits between the environment and the file's `@variables`, per environment
    and in memory only: per window in the editor (`src/utils/capturedValues.ts`),
    per run in the runner, per process in the MCP server. Implemented in
    `src/core/captures.ts`.

## Demo recording

`npm run demo` (Windows only) launches a VS Code with the extension, drives it
through `scripts/demo/script.cjs`, captures the window with `PrintWindow` and
assembles `media/shots/*.png` and the GIF. Nothing in the battery depends on
it.
