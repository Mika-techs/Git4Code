# Changelog

## Unreleased

## 0.5.4 (2026-12-07)

- The diff preview can be hidden from a Show Diff Preview toggle in the Git Log toolbar or the ✕ in its header,
  not only from View Options.

## 0.5.3 (2026-12-07)

- Update Project (Ctrl+T) and Update on the current branch no longer fail with "Cannot rebase onto multiple
  branches" when VS Code's git autofetch runs at the same time

## 0.5.2 (2026-12-07)

- Double-click on a file in the changes tree opens its diff again; double-click on a commit (all changes) and on a
  branch (show only this branch) work reliably
- Annotate: right-click a line number for Show Commit in Git Log and Show Commit Changes of that line's commit;
  Alt+click on the annotation or Ctrl+Alt+Shift+G shows the line's commit in the Git Log

## 0.5.1 (2026-12-07)

- The graph, branch labels and icons fall back to the theme's chart colors when the Git4Code colors are not
  available, instead of being drawn without color
- Checkout of a remote branch whose local branch has its own commits asks: Drop Local Commits (reset the local
  branch to the remote one) or Checkout and Rebase; a local branch that is only behind is fast-forwarded

## 0.5.0 (2026-12-07)

First release.

- Git Log tab in the bottom panel (Alt+9): branch tree with favorites, commit graph, filters (text or hash, branch,
  user, date, paths), several repositories in one log, log tabs
- Select several commits to see their changes merged per file; diff preview, multi-file diffs
- Commit, branch, tag and file actions; Push and Update Project dialogs
- Interactive rebase dialog, edit commit message, squash (also of commits that are not adjacent), fixup, drop
- File history (following renames) and history of selected lines
- Annotate (blame) in the editor gutter with previous revisions and options
- Stash and Git Console tabs
- All colors from the color theme
