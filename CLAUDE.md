# Git4Code

VS Code extension: a Git tool window (log with branch tree, commit graph, changes, diff preview; stash; git console;
blame annotations) inspired by the JetBrains Git tool window. Published as `mika-techs.git4code` on the VS Code
Marketplace and Open VSX. User docs live in `docs/guide/`, the code layout in `docs/guide/development.md`.

## Basics

- Plain JavaScript (CommonJS, `'use strict'`), no build step, no runtime dependencies. Do not add npm dependencies or a
  bundler.
- `src/` runs in the extension host, `media/` runs in the webviews. They talk through `postMessage` /
  `onDidReceiveMessage` (see `onMessage` in `src/extension.js`).
- Only `src/extension.js`, `src/rebase-actions.js`, `src/actions.js` and the view providers (`push-view.js`,
  `stash.js`, `console.js`) may `require('vscode')`.
  Everything else must run in plain Node, because the tests load it without VS Code.
- `media/graph.js` is shared: the webview loads it as a script, the tests `require` it. Keep its UMD-style export.
- VS Code engine `^1.95.0`; only use APIs available there.

## Conventions

- **All git calls go through `run()` in `src/git.js`.** It sets `LC_ALL=C` and `GIT_TERMINAL_PROMPT=0` and emits the
  events the Git Console tab shows. Never call `execFile('git', ...)` elsewhere; parse git output assuming `LC_ALL=C`.
- History rewriting (reword, squash, fixup, drop, interactive rebase) runs `git rebase -i` with a generated todo list
  via `GIT_SEQUENCE_EDITOR` (`src/rebase-editor.js`), never by editing `.git` internals.
- Destructive actions (reset, drop local commits, force push) ask first with a modal that names what is lost.
- **Colors come from the theme.** Use `var(--vscode-…)` theme variables. Custom colors are contributed as
  `git4code.*` in `package.json` and must be referenced with a fallback chain, e.g.
  `var(--vscode-git4code-graph-lane0, var(--vscode-charts-blue, #3794ff))`, since a contribution may be missing.
  New colors also go into `docs/guide/colors.md`.
- Webviews keep the CSP in `src/extension.js`: scripts only with the nonce, no inline handlers, no remote resources.
- Double-click in webviews: detect with `e.detail === 2` in the `mousedown` handler (rows rerender between clicks,
  so `dblclick` is unreliable).
- Editor decorations (blame annotations) cannot receive double-clicks; VS Code drops them. The annotation uses
  Alt+click, detected from the selection change it causes (`altClickOnAnnotation` in `src/extension.js`).
- Every new command needs its `contributes.commands` entry (and menu / keybinding entries where relevant) in
  `package.json` and a mention in the matching `docs/guide/*.md` page.
- Behavior is modeled on IntelliJ's Git tool window: same names for actions and dialogs ("Update Project",
  "Interactively Rebase from Here", …) and the same keyboard shortcuts where VS Code allows.

## Tests

```sh
node --test test/*.test.js
```

- `node:test` + `node:assert`, one suite per area in `test/`. Tests create throwaway repositories in `os.tmpdir()`
  with fixed `GIT_AUTHOR_DATE` / `GIT_COMMITTER_DATE` (see `repo()` in `test/git.test.js`).
- Add or update a test for every change in `src/` or `media/graph.js`. Tests must pass before committing.
- Webview behavior (`media/*.js` except `graph.js`) has no automated tests; verify it in VS Code
  (`npx @vscode/vsce package` and `code --install-extension git4code-<version>.vsix`), ideally in a throwaway
  profile (`code --user-data-dir <tmp> --extensions-dir <tmp>`) so the user's own windows are never touched.

## Changelog and releases

- **Every user-visible change adds a line under `## Unreleased` in `CHANGELOG.md`** in the same commit. Write it from
  the user's view ("Update Project no longer fails when …"), wrapped at 120 columns.
- `main` carries the next version with a `-dev` suffix. Do not change the version by hand.
- **Pushing to `main` with entries under `## Unreleased` publishes a public release automatically**: after CI passes,
  `.github/workflows/release.yml` tags `v<version>`, moves `main` to the next `-dev` version and publishes to the
  Marketplace, Open VSX and GitHub Releases. Pushes without Unreleased entries only run CI. So never push without
  being asked, and pull (`git pull --rebase`) before pushing, since the release workflow commits to `main`.
- Publishing uses trusted publishing (OIDC) only, no stored tokens. The workflow file name `release.yml` and the
  environment `release` are registered with both registries; renaming either breaks publishing.

## Git

- The repository uses SHA-256 object format (as does the GitHub repo); a SHA-1 clone cannot push.
- Commits use the author `Mika <mikatechs@protonmail.com>`.
- Commit messages: one plain English sentence describing the change (e.g. "Update Project no longer fails when a
  fetch runs at the same time"), no Conventional Commits prefixes, no session links or co-author trailers.
- Do not commit `.vsix` files (ignored).

## Style

- 4-space indentation, single quotes, semicolons, lines up to 120 columns.
- Comments explain why, not what. Keep functions small and pure where possible so they can be tested without VS Code.
- Texts in the UI and docs are English, short and concrete; the project is independent of JetBrains and must not use
  its logos or claim affiliation.
