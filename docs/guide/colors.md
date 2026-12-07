# Colors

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
