# Actions

Right-click a commit, a branch or tag (in the branches pane or on a label in the log) or a file in the changes tree.

Commits: Copy Revision Number, Copy Subject, Create Patch, Cherry-Pick, Checkout Revision, Show Repository at
Revision, Compare with Local, Compare Versions (two commits), Show Diff, Reset Current Branch to Here (soft, mixed,
hard, keep), Revert Commit, Undo Commit, Edit Commit Message (also of older commits), Fixup, Squash Into, Squash
Commits (also not adjacent), Drop Commits, Interactively Rebase from Here, Push All up to Here, New Branch, New Tag, Go to Parent
(→), Go to Child (←), Open in Browser (GitLab, GitHub, Bitbucket).

Branches and tags: Add to/Remove from Favorites, Checkout (of a remote branch whose local branch exists: switches to
it and fast-forwards it; if the local branch has its own commits, asks to **Drop Local Commits** (reset it to the
remote branch, uncommitted changes are kept) or **Checkout and Rebase**), New Branch from, Checkout and Rebase onto current,
Compare with current (the Range chip's ⇄ swaps between commits in the branch not in current and the other way
round), Show Diff with Working Tree, Show Diff with current, Rebase current onto, Merge into current, Update, Update
Selected (fast-forward from the upstream without checkout), Push, Track Branch (set the upstream of a local branch),
Rename, Delete, Push Tag, Show in Log Only.

Files: Show Diff, Show Diff for Selected Files, Compare with Local, Compare Before with Local, Edit Source (F4),
Open Repository Version, Revert Selected Changes, Cherry-Pick Selected Changes, Get from Revision, Show History,
Copy Path.

Toolbar: Refresh (F5), Fetch, Update Project… (Ctrl+T), Push… (Ctrl+Shift+K), show/hide panes, view options
(highlight my commits, grey out commits not in the current branch, merge commits in italics, columns, show long edges,
compact labels, Update Project Options…).

**Push** (toolbar, Ctrl+Shift+K, or Push… on a local branch): the dialog shows `branch → remote : target` (target
branch editable, remote picker with several remotes, "New" when the branch does not exist on the remote), the
outgoing commits (`git log <remote>/<target>..<branch>`, for a new branch everything not on any remote branch) and
the files of the selected commit (double-click for the diff). Options: Push tags (All or Current Branch, i.e.
`--tags` / `--follow-tags`) and Force push (`--force-with-lease`). A branch without upstream gets one (`-u`).

**Update Project** (toolbar, Ctrl+T): choose Merge (`git pull --no-rebase --autostash`) or Rebase (`git pull --rebase
--autostash`); the choice is remembered. With "Don't show again" the button updates directly with the remembered
choice; View Options → Update Project Options… (or the command "Update Project (Show Options Dialog)") shows the
dialog again.
