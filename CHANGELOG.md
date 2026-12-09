# Changelog

## Unreleased

## 0.5.8 (2026-12-09)

- The diff preview colors the code like the editor does, with the language's grammar and the current color theme,
  instead of showing plain text.

## 0.5.7 (2026-12-09)

- Edit Source (F4, or the editor and tab menus) in a read-only revision or diff side opened from the Git Log opens the
  working tree file at the matching line. F4 used to do nothing there, since VS Code's Jump to Source only knows its
  own git tabs.

## 0.5.6 (2026-12-08)

- The file trees (Changes, Stash, Push dialog, Paths filter) show the icons of the file icon theme, as the Explorer
  does, instead of one generic file icon.

## 0.5.5 (2026-12-07)

- Branches… (Ctrl+Shift+` in the Git Log, or the branch icon in its title bar) opens a searchable popup with the
  recent, local and remote branches and tags, their actions, Update Project, Push, New Branch and Checkout Tag or
  Revision.
- New Merge… and Rebase… dialogs with options: `--no-ff`, `--ff-only`, `--squash`, `--no-commit`, a commit message,
  rebasing another branch, `--onto`, `--root` and `--rebase-merges`.
- A merge, rebase, cherry-pick, revert or patch that stops with conflicts opens the Conflicts dialog: Accept Yours,
  Accept Theirs, Merge… in the merge editor, Mark Resolved, and Continue or Abort the operation.
- Manage Remotes… adds, renames, edits, removes and fetches remotes.
- Apply Patch… (also on .patch/.diff files in the Explorer) and Apply Patch from Clipboard apply all or some files of
  a patch to the working tree, with a three-way merge when it does not apply cleanly.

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
