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

**Edit Source** (F4, or the editor and tab menus) in a read-only revision or a diff side opened from git4code opens
the working tree file at the line matching the cursor; lines added or removed since that revision are taken into
account. The IntelliJ IDEA Keybindings extension binds F4 in every editor and diff editor, and its bindings take
precedence over git4code's, so with it add this to your `keybindings.json`:

```json
{ "key": "f4", "command": "git4code.editSource", "when": "editorTextFocus && resourceScheme == git4code" }
```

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

**Branches…** (branch icon in the Git Log title bar, Ctrl+Shift+` in the log, or the command palette): a searchable
popup with Update Project…, Push…, New Branch…, Checkout Tag or Revision…, then the recently checked out branches
(from the reflog), local branches (current one checked, favorites first, ↑/↓ against the upstream), remote branches
and tags. Pick a branch for its actions (Checkout, New Branch from, Compare, Rebase, Merge, Update, Push, Rename,
Delete, …). While a merge, rebase, cherry-pick or revert is in progress it starts with Resolve Conflicts….

The **…** menu of the Git Log title bar has the dialogs below and Apply Patch.

**Merge…**: merge a branch, tag or revision into the current branch. Options: fast-forward when possible (default),
always create a merge commit (`--no-ff`), fast-forward only (`--ff-only`), squash (`--squash`, the result is staged,
not committed), do not commit (`--no-commit`), skip commit hooks (`--no-verify`), allow unrelated histories and a
commit message. Ctrl+Enter merges.

**Rebase…**: rebase a local branch (default: the current one; another one is checked out first) onto a branch,
tag or revision (default: the upstream). Options: `--onto` another base, `--root`, keep merge commits
(`--rebase-merges`) and stash local changes around it (`--autostash`, on by default).

**Resolve Conflicts…**: when a merge, rebase, cherry-pick, revert or Apply Patch stops with conflicts, the Conflicts
dialog opens on its own (also from the command, the title bar menu or Branches…). It lists the conflicted files with
what each side did (Modified, Added, Deleted); the columns are named after the sides, e.g. Yours (main) and Theirs
(feature). In a rebase "Yours" is the branch being rebased onto and "Theirs" the commit being replayed, as git names
them. Accept Yours / Accept Theirs take that side's version for the selected files (a side that deleted the file
deletes it); Merge… (or double-click, Enter) opens the file in VS Code's merge editor; Mark Resolved stages files
fixed by hand (asks when they still contain conflict markers). The list follows changes made elsewhere. When no
conflict is left, Continue finishes the operation (a rebase may stop again at the next commit). Abort <operation>
asks first and returns to the state before it.

**Manage Remotes…**: the remotes of the repository with their URLs. Add… (name, URL, fetch right away), Edit…
(rename, change the URL; double-click or Enter), Remove (asks first; its remote-tracking branches are removed, nothing
changes on the server; Delete key) and Fetch (`git fetch --prune <remote>`).

**Apply Patch…** (also on `.patch` and `.diff` files in the Explorer) and **Apply Patch from Clipboard**: lists the
files the patch changes (with added/removed lines) to pick from, then applies them to the working tree. When the
patch does not apply cleanly it falls back to a three-way merge (`git apply --3way`, the changes are then staged
too), and conflicts open the Conflicts dialog.
