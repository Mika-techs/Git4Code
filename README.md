# Git4Code

A full Git tool window for VS Code, inspired by the Git tool window of the JetBrains IDEs: a branch tree, a commit
graph with filters, multi-commit selection with merged diffs, interactive rebase, push and update dialogs, stashes,
a git console and blame annotations. Opens in the bottom panel with **Alt+9**.

Git4Code is an independent project and not affiliated with or endorsed by JetBrains.

## Layout

- **Branches** (left): HEAD, Local, Remote (per remote, folders by `/`), Tags. Click navigates the log to the
  branch, double-click shows only that branch, right-click for branch actions. Ahead/behind counts next to
  local branches; the tooltip shows the tracking relationship (also on the tracked remote branch). Favorites (star
  on hover or Add to Favorites; `main`/`master` by default, saved per repository) come first in their group.
  Toolbar: Show Only My Branches (one of the last 20 commits not in the default branch is yours), Group by
  Directory, Expand All, Collapse All.
- **Log** (middle): graph, subject with branch/tag labels (`origin & main`), author, date, optional hash,
  committer, commit date and signature (GPG status, only read while the column is shown) columns.
  Columns can be resized and switched on and off (eye menu). Commits of the current branch not pushed yet get
  a green ↑, commits of its upstream not pulled yet a blue ↓.
- **Graph**: freed columns are reused and lanes shift left as soon as a column frees up. With **Show Long Edges**
  off (default, eye menu) an edge that passes 30 rows or more without a commit is cut to a short stub with an
  arrow at both ends; click an arrow to jump to the other end.
- **Tabs**: besides the main **Log** tab, more log tabs with their own filters, scroll position and selection:
  "Open New Tab" in the toolbar (+, with a copy of the current filters) or **Show in New Tab** on a branch or tag.
  The tab strip appears above the toolbar while there is more than one tab; click switches, middle-click or ✕
  closes (the Log tab stays). A tab is named after its branch or a short summary of its filters; open tabs and
  their filters are kept with the view.
- **Several repositories**: with more than one Git repository in the workspace the **Repositories** filter picks
  one, several or All. Several are shown in one combined log: the commits
  of all of them merged by date (each repository paged on its own), a narrow colored **Root** column (tooltip: the
  repository), "Root" in the details, and in the branches pane one node per repository with its HEAD, Local,
  Remote and Tags. Every action works on the repository of its commit, branch or file; actions on several commits
  need commits of one repository (the changes of commits of several repositories are shown below a folder per
  repository). Push… and Update Project… use the repository of the selected commit or ask.
  Fetch fetches all shown repositories. The choice is saved per workspace.
- **Changes and details** (right): the changed files of the selected commits as a tree (or flat list), the
  full message, author, committer, merge parents and the branches that contain the commit.

- **Diff preview** (right of the changes, or below the log): the diff of the file selected in the changes tree,
  side-by-side with line numbers, word-level highlights and synchronized scrolling, or unified. Previous/Next
  Difference (Shift+F7/F7), Open in Editor (Ctrl+D). View options: Show Diff Preview, Diff Preview: Right/Bottom.

## Selecting commits

Click, Ctrl+click, Shift+click, Shift+arrows, Ctrl+A. With several commits selected the changes are merged:
per file, the version before the oldest selected commit that touched it against the version after
the newest one. Ctrl+D, Enter or double-click opens all of them in one multi-file diff; double-click on a file
opens its diff. A single merge commit shows its changes per parent: the header's "Changes to Parent 1 / Parent 2"
switch picks the parent that diffs and file actions use as "before" (default parent 1).

## Filters

Text or hash (with regex and match case), Branch (Ctrl+click for several), User (checkboxes or Ctrl+click for
several, "me"), Date (presets, or Select… for a from–to range of days), Paths (recent paths, or Select… for a tree
of the repository's folders and files at HEAD with checkboxes, a name/path filter and an editable path list). A
hash in the search box goes to that commit. While typing, the search box suggests matching branches (sets the
Branch filter), tags (goes to the tag's commit), the last 10 searches (Alt+Down shows them) and "Go to hash" for
hex text; arrows, Enter and Escape navigate. Repositories (only with several in the workspace: All, one, or
several with the checkboxes or Ctrl+click; a branch filter then applies to the repositories that have the branch,
the paths of the Paths filter are relative to each repository). "Show History" in the explorer, editor and tab menus opens the log
filtered by the file (following renames, `git log --follow`) or folder. "Show History for
Selection" in the editor menu shows the commits that changed the selected lines (or the current line, `git log -L`).

## Actions

Commits: Copy Revision Number, Copy Subject, Create Patch, Cherry-Pick, Checkout Revision, Show Repository at
Revision, Compare with Local, Compare Versions (two commits), Show Diff, Reset Current Branch to Here (soft, mixed,
hard, keep), Revert Commit, Undo Commit, Edit Commit Message (also of older commits), Fixup, Squash Into, Squash
Commits (also not adjacent), Drop Commits, Interactively Rebase from Here, Push All up to Here, New Branch, New Tag, Go to Parent
(→), Go to Child (←), Open in Browser (GitLab, GitHub, Bitbucket).

Branches and tags: Add to/Remove from Favorites, Checkout, New Branch from, Checkout and Rebase onto current,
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

## Annotate

Right-click the line numbers → **Annotate with Git Blame** (also in the editor menu, or Ctrl+Alt+Shift+A).
Each line gets "date author" (last name), the background colored by age in five steps from newest to oldest
(theme colors `git4code.annotate.age1` … `age5`, see Colors). Lines not
committed yet stay empty, and the annotation follows edits. The lines of the commit under the cursor are
highlighted in the annotation column. Hover a line's annotation for the commit message and Annotate Previous
Revision, Show in Git Log, Show Diff (this file in that commit), Show Commit Changes, Copy Revision Number and
Options…. Close it from the same menus.

Read-only revisions (diff sides, "Open Repository Version") can be annotated too; they are blamed at their
revision. **Annotate Previous Revision** (hover link, line number menu or command palette, for the line under
the cursor) opens the file as of the parent of that line's commit, already annotated and at about the same
line, and can be repeated to step further back (renames are followed).

**Annotation Options…** (line number menu, hover link or command palette) toggles the settings `git4code.annotate.*`:

| Setting | Default | |
|---|---|---|
| `colorBy` | `age` | `age`, `author` (a stable color per author) or `none` |
| `showDate`, `showAuthor` | on | columns |
| `showRevision` | off | short hash column |
| `showCommitNumber` | off | `#12`: the commit's number in the file history, the oldest is `#1` |
| `dateFormat` | `short` | `dd.MM.yy` or `relative` ("3 months ago") |
| `ignoreWhitespace` | off | `git blame -w` |
| `detectMovedWithinFile` | off | `git blame -M` |
| `detectMovedAcrossFiles` | off | `git blame -C` |

Columns are in the order number, revision, date, author and padded, so the column has one width.

## Stash

The **Stash** tab next to the Log: the stashes of the repository selected in the log (`stash@{n}`, message, branch,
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

The **Console** tab lists every git command the extension runs, time, repository,
command line, duration and result (✓, or the exit code, red when the command failed). Click a command to expand
its output (stderr first). Filter by text, show only failed commands, Expand/Collapse All, Clear. It follows new
commands while scrolled to the end; scroll up to pause. The last 500 commands are kept.

## Colors

All colors come from the active color theme. Git4Code registers these theme colors; their defaults point to the
theme's own colors where it has fitting ones (`charts.*`, `gitDecoration.*`), so the log looks native in every
theme. Change them per theme with `workbench.colorCustomizations`, e.g.
`"workbench.colorCustomizations": { "[Some Theme]": { "git4code.annotate.age1": "#2e6f9e99" } }`.

| Color | Default |
|---|---|
| `git4code.graph.lane1` … `lane10` | `charts.blue`, `charts.green`, `charts.orange`, `charts.purple`, `charts.yellow`, `charts.red`, terminal cyan, magenta, bright blue, bright green |
| `git4code.ref.local`, `.remote`, `.tag`, `.head` | `charts.yellow`, `charts.purple`, `charts.green`, `charts.blue` |
| file status in the changes tree | `gitDecoration.modifiedResourceForeground`, `…added…`, `…deleted…`, `…renamed…` |
| `git4code.sync.outgoing`, `.incoming` | `charts.green`, `charts.blue` |
| `git4code.signature.good`, `.warning`, `.bad` | `charts.green`, `charts.yellow`, `errorForeground` |
| `git4code.favorite` | `charts.yellow` |
| `git4code.annotate.age1` … `age5` | blue to grey, fading with age (own values for light and dark themes) |
| `git4code.annotate.author1` … `author8` | eight distinct muted colors |
| `git4code.annotate.foreground`, `.highlightBackground` | `editor.foreground`, a translucent blue |

## Build

```sh
node --test test/*.test.js
npx @vscode/vsce package
code --install-extension git4code-0.5.0.vsix
```

## License

MIT, see [LICENSE](LICENSE).
