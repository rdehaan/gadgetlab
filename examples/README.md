# Example projects

One `.gdg` file per gallery example, each with a golden file `<name>.expected.json` (spec §12).
The core test `packages/core/test/golden.test.ts` checks every example against its golden file,
and CI runs `gadgetlab check` over every example.

| Example                                                    | Shows                                                                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`sat3_to_col3.gdg`](sat3_to_col3.gdg)                     | 3-SAT to 3-colouring, the worked example of spec §11, with the witness maps of §6                                                                                   |
| [`sat3_to_vc.gdg`](sat3_to_vc.gdg)                         | 3-SAT to Vertex Cover: a budget, a cost summary, a fragment encoding, combine rules and an `accept` block                                                           |
| [`partition_to_sched2.gdg`](partition_to_sched2.gdg)       | Partition to two-machine scheduling: numeric parameters, `param/3` in the reduction, the fact table as the main editor                                              |
| [`sat3_to_hamcycle.gdg`](sat3_to_hamcycle.gdg)             | 3-SAT to Hamiltonian Cycle: a non-local target, hand-written observe rules over a witness with two `elem` arguments, tests in mode `concrete`                       |
| [`qcnf2_to_colext2.gdg`](qcnf2_to_colext2.gdg)             | For-all-exists 3-CNF to 2-colouring extension (spec §7): quantified blocks, the quantified solver, and an included library file                                     |
| [`review_sat3_to_is.gdg`](review_sat3_to_is.gdg)           | A review with an AI in progress: review notes (`%@`) with a proof sketch, rounds and threads, and the hand-off stamp; see the guide page "Reviewing with an AI"     |
| [`sat3_to_is.gdg`](sat3_to_is.gdg)                         | 3-SAT to Independent Set: conflict edges with `out/1`, the `self` child at the contract level, and a deliberately broken reduction                                  |
| [`clique_to_mcclique.gdg`](clique_to_mcclique.gdg)         | Clique to Multicoloured Clique: an fpt-reduction with no gadgets                                                                                                    |
| [`qbf_to_acol.gdg`](qbf_to_acol.gdg)                       | QBF to the alternating colouring game: a PSPACE-complete source, game trees evaluated in a plain encoding, an included library file                                 |
| [`nae3_to_col3.gdg`](nae3_to_col3.gdg)                     | NAE-3-SAT to 3-colouring: the solution of the user guide's exercise, "A reduction from scratch"; its blocks are quoted there as excerpts                            |
| [`sat4_to_sat3.gdg`](sat4_to_sat3.gdg)                     | A parsimonious reduction, 4-SAT to 3-SAT: `count` properties for unique extensions, `expect parsimonious, levin`, and the textbook split, which is not parsimonious |
| [`sat3_to_col3_levin.gdg`](sat3_to_col3_levin.gdg)         | A Levin reduction, 3-SAT to 3-colouring: a total forward map that colours every vertex, checked by `expect levin`                                                   |
| [`naeflip_to_cutflip.gdg`](naeflip_to_cutflip.gdg)         | A PLS reduction, positive NAE-Max-3SAT/flip to Max-Cut/flip: local optima as solutions, `expect pls` and `witnesses all`                                            |
| [`unsat_to_ci.gdg`](unsat_to_ci.gdg)                       | A compilability reduction, \*-3UNSAT to clause inference: `depends` statements for the fixed part, quantified problems                                              |
| [`dnf_to_mdnf.gdg`](dnf_to_mdnf.gdg)                       | A prediction-preserving (PAC) reduction, DNF to monotone DNF: `depends` statements for concepts and examples                                                        |
| [`sat3_to_vc_std.gdg`](sat3_to_vc_std.gdg)                 | 3-SAT to vertex cover written against the standard library: `include "std:sat3".`, `include "std:vc".`, and the library's cover gadgets                             |
| [`subsetsum_to_partition.gdg`](subsetsum_to_partition.gdg) | Subset sum to partition against the standard library: a numeric reduction with a guard, and a total forward map (`expect levin`)                                    |

Every example has a guided tour (M23; `tour` may still be left out of a gallery entry, and the
start screen then offers only **Open**). `nae3_to_col3.gdg` is the exercise's solution, and the
last five show the kinds of reduction of the guide page "Kinds of reductions". The last two (M15) use only the standard
library ([`../library/`](../library/)) for their problems and gadgets; the existing examples keep
their own problem blocks. The last two (M16) are parameterised reductions with claims about the
image's parameter and size.

[`gallery.json`](gallery.json) is the gallery of the start screen: a title, a blurb, feature
tags and a guided tour. Core validates it (`packages/core/src/gallery.ts`), and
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
