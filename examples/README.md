# Example projects

One `.gdg` file per gallery example, each with a golden file `<name>.expected.json` (spec §12).
The core test `packages/core/test/golden.test.ts` checks every example against its golden file,
and CI runs `gadgetlab check` over every example.

| Example                                              | Shows                                                                                                                                         |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| [`sat3_to_col3.gdg`](sat3_to_col3.gdg)               | 3-SAT to 3-colouring, the worked example of spec §11, with the witness maps of §6                                                             |
| [`sat3_to_vc.gdg`](sat3_to_vc.gdg)                   | 3-SAT to Vertex Cover: a budget, a cost summary, a fragment encoding, combine rules and an `accept` block                                     |
| [`partition_to_sched2.gdg`](partition_to_sched2.gdg) | Partition to two-machine scheduling: numeric parameters, `param/3` in the reduction, the fact table as the main editor                        |
| [`sat3_to_hamcycle.gdg`](sat3_to_hamcycle.gdg)       | 3-SAT to Hamiltonian Cycle: a non-local target, hand-written observe rules over a witness with two `elem` arguments, tests in mode `concrete` |
| [`qcnf2_to_colext2.gdg`](qcnf2_to_colext2.gdg)       | For-all-exists 3-CNF to 2-colouring extension (spec §7): quantified blocks, the quantified solver, and an included library file               |
| [`sat3_to_is.gdg`](sat3_to_is.gdg)                   | 3-SAT to Independent Set: conflict edges with `out/1`, the `self` child at the contract level, and a deliberately broken reduction            |
| [`clique_to_mcclique.gdg`](clique_to_mcclique.gdg)   | Clique to Multicoloured Clique: an fpt-reduction with no gadgets                                                                              |
| [`qbf_to_acol.gdg`](qbf_to_acol.gdg)                 | QBF to the alternating colouring game: a PSPACE-complete source, game trees evaluated in a plain encoding, an included library file           |
| [`nae3_to_col3.gdg`](nae3_to_col3.gdg)               | NAE-3-SAT to 3-colouring: the solution of the user guide's exercise, "A reduction from scratch"; its blocks are quoted there as excerpts      |

The last four have no guided tour (`tour` may be left out of a gallery entry); three are there to play with, and
the last is the exercise's solution.

[`gallery.json`](gallery.json) is the gallery of the start screen: a title, a blurb, feature
tags and, for most examples, a guided tour. Core validates it (`packages/core/src/gallery.ts`), and
`packages/core/test/gallery.test.ts` replays every tour against the solver: each step's edit is
applied and its condition must then hold. The build publishes this directory beside the app, so
an example opens by link: `?src=examples/<name>.gdg`.

[`lib/`](lib/) holds the library files that examples include. They are not examples themselves:
the golden test and `pnpm check-examples` read only the `.gdg` files of this directory.

A golden file holds:

- `statuses`: the status of every checked object, by name.
- `relations`: the interface relation of every gadget that has one. Each row is one interface
  state, with its atoms in clingo's term order, joined by spaces. For a composite this is the
  relation that stands for it as a child: the abstract one, or the concrete one in mode
  `concrete`.
- `sides`: for each composite, the rows of its abstract and concrete relations.
- `tests`: for each test, the summary of its run: instances, yes and no counts on each side,
  failures, timeouts, and the witness-map checks per block. Samples and witness draws are
  seeded, so the numbers reproduce.

`pnpm gen-golden <name>` writes the golden file of an example from a fresh check. Use it for a
new example, or after checking the new values by hand or with native clingo; never to make a
failing golden test pass.
