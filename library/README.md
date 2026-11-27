# The standard library

Problems that most reductions need, bundled with the app and the CLI and included by name:

```gdg
gadgetlab 1
include "std:sat3".
include "std:col3".
```

`std:<name>` is the file `std/<name>.gdg` here. It works offline, in the CLI and in the app, and
is versioned with the app; the fingerprint of every check covers the included text, so a project
states exactly which definitions it used.

Every file holds one problem, named after the file, and its blocks are named with the problem's
name as a prefix (`col3_palette`, `vc_tri_two`), so that several library problems can be included
together. Every problem has an encoding, a fragment where global constraints need one, observe
rules where it is a target of gadget reductions, a view, at least four known answers, a
`reference` decider and a test on the problem; targets of the classic reductions also have their
standard gadgets with properties. Each file is a golden test with `std/<name>.expected.json`
(`packages/core/test/library.test.ts`); write it with `pnpm gen-golden std:<name>`.

| Area             | Problems                                                             |
| ---------------- | -------------------------------------------------------------------- |
| SAT and CSP      | `cnf`, `sat3`, `nae3`, `oneinthree3`, `qcnf2`, `col3` (with gadgets) |
| Graphs           | `indset`, `vc` (with gadgets), `clique`, `domset`, `hamcycle`        |
| Parameterised    | `mcclique`, `gridtiling`                                             |
| Numbers and sets | `subsetsum`, `partition`, `x3c`                                      |

The user guide's page "The standard library" lists each problem's signature.
