# Write-ups in LaTeX

Results should travel into papers. GadgetLab writes gadget figures as TikZ, relation tables as
LaTeX tables, and a summary of what was checked, in words a paper can quote without claiming
more than was shown.

```bash
pnpm cli tex examples/sat3_to_col3.gdg --no-tests --out tex
cd tex && pdflatex writeup.tex
```

## What is written

- **A figure per gadget and instance**, as a `tikzpicture`: the elements at their positions in
  the `layout` block (in the app, also where the canvas placed them automatically; otherwise on a
  circle), with the view's shapes, links and labels, the ports drawn with a double outline, and
  a painted witness as fills, rings and bold links. It needs `\usepackage{tikz}` and
  `\usetikzlibrary{shapes.geometric}` (for diamonds, triangles and hexagons).
- **A relation table**, as a plain `tabular`: one column per port and per summary (headed
  Σ), one row per interface state, `--` for an empty cell.
- **The summary of checked lemmas** (`summary.tex`), an `itemize` with one item per property,
  contract, implementation, refinement check, known answer and test of the current results, each
  with what its status means:

  | Status | Written as |
  | --- | --- |
  | Verified | holds; checked exhaustively for this finite object, relative to the encoding and the solver |
  | Verified, assuming stubs | holds, checked exhaustively, assuming the contracts of unimplemented stubs |
  | Tested (n instances) | tested on n instances with no counterexample (bounded evidence, not a proof) |
  | Refuted | refuted: a counterexample was found |
  | Unknown | not decided: a limit was reached |

  Properties carry their formula in `\texttt`, which needs `\usepackage[T1]{fontenc}` for its
  braces. Objects that were not checked are left out, and a comment says how many.

Every piece starts with a comment saying what it needs, so it can be `\input` into a paper as it
is, or copied and edited.

## In the app

**Export** in the toolbar has a LaTeX section:

- **Figure and table** of the open gadget or instance downloads `<name>.tex`. The figure uses the
  canvas's layout, and the witness painted on the canvas, if any (Solve on an instance, or a row
  of the relation table on a gadget).
- **Summary of what was checked** downloads `summary.tex` from the results that are current.
  Tests appear only once they have run.

## From the command line

`gadgetlab tex <project.gdg> [<name> ...] [--out <dir>] [--no-tests]` checks the project and
writes a file per gadget and instance of the project's own file (or the named blocks; a composite
gets its table only), `summary.tex`, and `writeup.tex`, a document that inputs them all. See
[Command line](cli.md).

Next: [The example gallery](examples.md).
