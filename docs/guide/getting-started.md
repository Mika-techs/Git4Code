# Getting started

## Requirements

- VS Code 1.95 or newer
- Git on the `PATH` (Git4Code calls the `git` command line; any recent version works, history for selected lines
  needs Git 2.x)
- VS Code's built-in Git extension enabled (Git4Code uses it to find the repositories of the workspace)

## Install

From the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=mika-techs.git4code), or for
VSCodium, Cursor and other editors from [Open VSX](https://open-vsx.org/extension/mika-techs/git4code): search for
**Git4Code** in the Extensions view, or run

```sh
code --install-extension mika-techs.git4code
```

Each [GitHub release](https://github.com/Mika-techs/Git4Code/releases) also has the `.vsix`.

## First steps

1. Open a folder that contains a Git repository.
2. Press **Alt+9** (or run **Git4Code: Show Git Log**). The **Git Log** tab opens in the bottom panel, next to
   **Stash** and **Git Console**.
3. Click a commit to see its changed files and its message on the right. Ctrl+click or Shift+click more commits:
   the changes tree then shows the changes of all of them merged, file by file.
4. Double-click a file for its diff, or press **Ctrl+D** for all selected changes in one multi-file diff.
5. Right-click a commit, a branch or a file for its actions. See [Actions](actions.md).

For a file's history, right-click it in the explorer, in the editor or on its tab and choose **Show History**. For
the history of some lines, select them and choose **Show History for Selection**. For blame, right-click the line
numbers and choose **Annotate with Git Blame** (see [Annotate](annotate.md)).

## Keyboard

| Key | Where | |
|---|---|---|
| Alt+9 | anywhere | show the Git Log |
| Ctrl+F | log | focus the search box (text or hash) |
| ↑ ↓, Shift+↑ ↓, Ctrl+A | log | select commits |
| → / ← | log | go to the parent / child commit |
| Enter, Ctrl+D | log, changes | show the diff |
| F2 | log | edit the commit message |
| Ctrl+Alt+Shift+C, Ctrl+C | log | copy the revision number |
| F5 | log | refresh |
| Ctrl+T | log | Update Project… |
| Ctrl+Shift+K | log | Push… |
| Ctrl+Shift+` | log | Branches… |
| F4 | changes | open the file |
| F4 | revision, diff side | Edit Source: open the working tree file at the matching line |
| F7 / Shift+F7 | diff preview | next / previous difference |
| Ctrl+Alt+Shift+A | editor | toggle the blame annotations |
| Ctrl+Alt+Shift+G | annotated editor | show the cursor line's commit in the Git Log |
