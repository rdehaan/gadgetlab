# Example projects

One `.gdg` file per gallery example, each with a golden file `<name>.expected.json` (spec §12).
The core test `packages/core/test/golden.test.ts` checks every example against its golden file,
and CI runs `gadgetlab check` over every example.

| Example | Shows |
| --- | --- |
| [`sat3_to_col3.gdg`](sat3_to_col3.gdg) | 3-SAT to 3-colouring, the worked example of spec §11, with the witness maps of §6 |
| [`qcnf2_to_colext2.gdg`](qcnf2_to_colext2.gdg) | For-all-exists 3-CNF to 2-colouring extension (spec §7): quantified blocks, the quantified solver, and an included library file |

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

Each milestone that adds a check updates the statuses. For example, properties change from
`not-checked` to their verified status in milestone 2. Regenerate a golden file only after
checking the new values by hand or with native clingo.
