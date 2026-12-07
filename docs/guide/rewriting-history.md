# Rewriting history

History rewriting (edit message, fixup, squash, drop, interactive rebase) runs `git rebase -i --autostash` with a
generated todo list (`--root` when the root commit is involved). It refuses commits outside the current branch and
ranges with merge commits, and asks before rewriting pushed commits. When a step conflicts the rebase stops; resolve
it in Source Control or abort from the notification.

**Interactively Rebase from Here** opens a rebase dialog: the commits from the selected one to HEAD, oldest
on top, each with an action (Pick, Edit, Reword, Squash, Fixup, Drop; dropdown, toolbar or the keys P E R S F D).
Reorder by drag and drop or Alt+Up/Alt+Down. Reword edits the message inline; squash groups get one editable
message for the combined commit. Reset restores the original plan, Start Rebasing (Ctrl+Enter) runs it. Edit stops
the rebase at that commit; amend it and click Continue Rebase in the notification (or continue from Source
Control).

**Fixup…** and **Squash Into…** commit the staged changes (if nothing is staged: all changes of tracked files,
after asking) as `fixup!`/`squash!` commit of the selected commit and autosquash it right away; Squash Into asks
for the message of the resulting commit.
