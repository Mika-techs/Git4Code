# Stash and Console

## Stash

The **Stash** tab in the bottom panel (next to **Git Log**): the stashes of the repository selected in the log (`stash@{n}`, message, branch,
date) on the left, the changed files of the selected stash on the right, as a tree or flat list. Untracked files
stashed with "include untracked" (the stash's third parent) are listed too, marked "untracked". Double-click a file
for its diff (the stash's base commit against the stash); double-click a stash, Enter or Ctrl+D shows all files in
one multi-file diff.

Actions in the toolbar and the context menu: Stash Changes… (message, include untracked files, keep index), Apply,
Pop, Unstash as Branch… (`git stash branch`), Drop (Delete, asks first), Clear (asks first), Copy Revision Number,
Refresh. With **Reinstate index** on, Apply and Pop also restore what was staged (`--index`). Before applying or
dropping, the view checks that `stash@{n}` still is the selected stash, so a stash list changed elsewhere never
drops the wrong one. The list refreshes when the repository changes and when the tab is shown.

## Console

The **Git Console** tab lists every git command the extension runs, time, repository,
command line, duration and result (✓, or the exit code, red when the command failed). Click a command to expand
its output (stderr first). Filter by text, show only failed commands, Expand/Collapse All, Clear. It follows new
commands while scrolled to the end; scroll up to pause. The last 500 commands are kept.
