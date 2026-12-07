# Building and testing

Git4Code is plain JavaScript: no build step and no runtime dependencies.

```sh
node --test test/*.test.js         # unit and integration tests (they create throwaway Git repositories)
npx @vscode/vsce package           # git4code-<version>.vsix
code --install-extension git4code-0.5.0.vsix
```

The tests need Node 18 or newer and `git` on the `PATH`.

## Layout of the code

| Path | |
|---|---|
| `src/extension.js` | activation, the webview provider of the log, commands, Annotate |
| `src/git.js` | all `git` calls of the log: log, refs, changes, merged changes of several commits |
| `src/history.js`, `src/multirepo.js` | file and line history, the combined log of several repositories |
| `src/rebase.js`, `src/rebase-editor.js`, `src/rebase-actions.js` | history rewriting with generated rebase todo lists |
| `src/push.js`, `src/push-view.js`, `src/branches.js`, `src/markers.js` | push, update, branch actions, ↑/↓ markers |
| `src/blame.js` | Annotate |
| `src/stash*.js`, `src/console*.js` | the Stash and Git Console tabs |
| `media/` | the webviews: `log.js` (the log), `graph.js` and `graph-view.js` (the commit graph), `diff.js` and `preview.js` (diff preview), `filters.js`, `branchtree.js`, `push.js`, `rebase.js`, `stash.js`, `console.js` |
| `test/` | `node:test` suites, one per area |

Everything outside `src/extension.js` and the view providers runs without VS Code, which is what the tests use.

## Releasing

`main` carries the next version with a `-dev` suffix. Run the **Release** workflow (Actions → Release → Run
workflow): it tests, packages and tags `v<version>`, moves `main` to the next `-dev` version, and publishes the `.vsix`
to the VS Code Marketplace, Open VSX and a GitHub release. Both registries trust the workflow (trusted publishing),
no tokens are stored. Add the changes of a release under `## Unreleased` in `CHANGELOG.md` before running it.
