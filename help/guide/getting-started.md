# Getting started

GadgetLab is a workbench for reduction gadgets. You write problems and gadgets as small clingo
programs. GadgetLab computes each gadget's **interface relation** exhaustively, checks your
properties and contracts against it, and tells you exactly what holds.

Everything runs in your browser. Projects are saved in the browser as you type, and nothing is
sent to a server.

## Open the worked example

1. On the start screen, find **3-SAT to 3-colouring** in the example gallery and press
   **Open**. (**Take the tour** opens it with a guided tour instead.)
2. In the project tree on the left, click **or2**. The editor jumps to the gadget, and the
   results panel on the right shows its relation: 21 rows, one per interface state.
3. Under **Properties and contracts**, `or2_iff` and `or2_spec` show **Verified**.

The [tutorial](tutorial.md) continues from here: you break a property, read the counterexample,
and fix it again.

## The four regions

| Region              | What it shows                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------- |
| Project tree (left) | Every block, with properties and contracts under their gadget, and a status mark on each |
| Editor (centre)     | The whole project text, with tabs for the objects you opened                             |
| Results (right)     | The relation table, properties and contracts of the active object                        |
| Console (bottom)    | Problems (lint and clingo messages), the log, and the job queue                          |

The text is the project. There is no hidden state: what you see in the editor is exactly what
is saved, and what `Save` writes to a `.gdg` file.

## Next steps

- [Tutorial](tutorial.md): the `or2` gadget, step by step.
- [Concepts](concepts.md): problems, gadgets, relations and statuses.
- [Properties and contracts](properties.md): how to state what a gadget does.
- [The workbench](workbench.md): every panel and what it does.
- [Exercise: a reduction from scratch](exercise.md): build a reduction yourself, from a blank
  project, and learn the recipe for your own.
- [The example gallery](examples.md): twenty complete projects, six of them with a tour.
- [Working with Claude Code](claude-code.md): develop a reduction from your proof sketch with
  Claude Code, round by round, from setting up a folder to the last round.
- [Reviewing with an AI](review.md): turn a proof sketch on paper into a checked project with an
  AI, and review its work round by round in the Notes tab.
- [Kinds of reductions](reduction-kinds.md): parsimonious, Levin, PLS, compilability and
  prediction-preserving reductions, and how to test each.
- [Sharing and including files](sharing.md): links, library files, fragments, offline use.
