# The log

The **Git Log** tab in the bottom panel (Alt+9).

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
  full message, author, committer, merge parents and the branches that contain the commit. Files and folders show
  the icons of the file icon theme (`workbench.iconTheme`), as in the Explorer; the Stash tab, the Push dialog and
  the Paths filter use them too.

- **Diff preview** (right of the changes, or below the log): the diff of the file selected in the changes tree,
  side-by-side with line numbers, word-level highlights and synchronized scrolling, or unified. Previous/Next
  Difference (Shift+F7/F7), Open in Editor (Ctrl+D). Hide it with the ✕ in its header or the Show Diff Preview
  toggle in the toolbar (next to Show Changes and Details); View Options also has Show Diff Preview and
  Diff Preview: Right/Bottom. Code is colored like in the editor, with the language's grammar, the color theme and
  `editor.tokenColorCustomizations`; semantic highlighting from language servers is not applied.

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
