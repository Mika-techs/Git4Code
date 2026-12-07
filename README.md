<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/git4code-logo-dark.png">
    <img src="docs/images/git4code-logo.png" alt="Git4Code" width="340" align="left">
  </picture>
</p>

<h3><em>Your whole Git history, one panel away.</em></h3>

A Git tool window for VS Code.

<br clear="left">

Git4Code adds a Git log to the bottom panel of VS Code: a branch tree, a commit graph with filters, and the changes,
message and diff of whatever you select. Select several commits and it shows their changes merged into one diff.
From there you check out, cherry-pick, revert, reset, rebase interactively, push and update, without leaving the
editor. It also brings a stash view, a console of every git command it runs and blame annotations in the editor
gutter. It is inspired by the Git tool window of the JetBrains IDEs, works with any color theme and needs nothing
but `git` on the `PATH`.

Install it from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=mika-techs.git4code)
or [Open VSX](https://open-vsx.org/extension/mika-techs/git4code).

## Example

![The Git Log tab: branches, commit graph, two selected commits with their merged changes and a diff preview](docs/images/screenshot.png)

Press **Alt+9**, click a commit, Ctrl+click a second one: the changes tree shows what both commits changed, the
details show both messages, and the diff preview shows the selected file. Right-click a commit for Cherry-Pick,
Revert, Reset, Edit Commit Message, Squash Commits, Interactively Rebase from Here and more.

## Documentation

- [Getting started](docs/guide/getting-started.md): requirements, installation, first steps and keyboard shortcuts
- [The log](docs/guide/log.md): branches, graph, tabs, several repositories, selecting commits, filters, file and
  line history
- [Actions](docs/guide/actions.md): commit, branch, tag and file actions, the Push and Update Project dialogs, Branches,
  Merge, Rebase, Conflicts, Manage Remotes and Apply Patch
- [Rewriting history](docs/guide/rewriting-history.md): interactive rebase, editing messages, squash, fixup and drop
- [Annotate](docs/guide/annotate.md): blame in the editor gutter, previous revisions and options
- [Stash and Console](docs/guide/stash-and-console.md): the Stash and Git Console tabs
- [Colors](docs/guide/colors.md): the theme colors Git4Code uses and how to change them
- [Building and testing](docs/guide/development.md): tests, packaging and the layout of the code

Git4Code is an independent project and not affiliated with or endorsed by JetBrains.

## License

[MIT](LICENSE)
