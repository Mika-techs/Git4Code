# Annotate

Right-click the line numbers → **Annotate with Git Blame** (also in the editor menu, or Ctrl+Alt+Shift+A).
Each line gets "date author" (last name), the background colored by age in five steps from newest to oldest
(theme colors `git4code.annotate.age1` … `age5`, see Colors). Lines not
committed yet stay empty, and the annotation follows edits. The lines of the commit under the cursor are
highlighted in the annotation column. Hover a line's annotation for the commit message and Annotate Previous
Revision, Show in Git Log, Show Diff (this file in that commit), Show Commit Changes, Copy Revision Number and
Options…. Close it from the same menus.

**Alt+click** an annotation to show its commit in the Git Log. The same is in the menu of a line number (**Show Commit
in Git Log**, **Show Commit Changes**) and on **Ctrl+Alt+Shift+G** for the cursor line. (VS Code drops double-clicks on
the annotation column before an extension sees them, so Alt+click takes their place.)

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
