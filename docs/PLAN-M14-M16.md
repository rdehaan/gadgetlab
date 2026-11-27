# Scope of milestones 14 to 16

2026-11-27. Drawn from the priorities of [`FUTURE.md`](FUTURE.md) and agreed with the author.
Each milestone ends like the others: a note in `docs/milestones/`, the user guide and the AI
reference updated, golden tests for every new example, all tests green. The **(language)**
items were agreed as written below; the spec records each in §3 to §7.

| Milestone | Theme | Priorities of FUTURE.md |
| --- | --- | --- |
| M14 | Encodings you can trust | 2 (all four parts) |
| M15 | The standard library and the formula view | 1 and 3 |
| M16 | Parameterised complexity | 5, with a grid renderer for grid tiling |
| later | Gadget synthesis (M17), TikZ and LaTeX (M18), stronger evidence (M19) | 4, 6, 7 |

**Why this order.** The library (priority 1) is only worth having if each problem in it is
demonstrably right, and the tools for that are priority 2; so M14 builds them, and M15 uses them
on every library problem. Parameterised complexity needs the parameterised problems of the
library (multicoloured clique, grid tiling), so it follows M15.

## Decisions of the author

1. **Order:** parameterised complexity is M16; gadget synthesis may follow as M17.
2. **Library names:** problem-prefixed block names (`col3_palette`), no namespacing feature.
3. **Library scope in M15:** about 15 problems, every one complete; the rest alongside M16.
4. **The reference decider:** ASP and Lua.
5. **Size measure** for kernels and growth: both facts and elements, chosen per claim.
6. **The existing examples** keep their own problem blocks; new examples use the library.
7. **The language additions** are approved as written below.

---

## M14 — Encodings you can trust

**Goal:** an encoding bug shows up as an encoding bug, at the problem, before any reduction is
written.

- **Known-answer instances (language):** `expect yes.`, `expect no.` and `expect count N.` in an
  `instance` block, checked automatically on edit like a property; Refuted with the solution
  found or the count. Quantified problems: `yes` and `no` only.
- **A reference decider, and tests on a problem (language):** `reference { … }` in a problem
  (plain clingo, or a Lua function called from one rule); `test <name> on <problem>` compares the
  encoding with the reference on every instance ("encoding and reference disagree"); with
  `expect parsimonious` it compares solution counts. It reuses the test machinery of M6.
- **Sanity checks**, as warnings: the encoding never said no (or yes); a witness predicate is
  never true; a fragment with no solution where the encoding has one.
- **The problem wizard:** a dialog (New problem) and `gadgetlab new problem`, from core's
  `scaffoldProblem`.
- **Acceptance:** the worked example's `sat3` and `col3` with references and known answers are
  Verified; a sign flipped in `ok/1` is caught by a known answer and by the reference test; the
  wizard's output for each shape parses, passes lint, and its test runs; a guide page; the
  exercise uses known answers.

## M15 — The standard library and the formula view

**Goal:** a reduction between classic problems starts with two `include` lines.

- **The library mechanism (language):** `include "std:sat3".` resolves to `library/std/sat3.gdg`
  in the CLI and in the app (offline), versioned with the app, fingerprinted like any include.
  Blocks named after their problem (`sat3`, `col3_palette`). A library browser in the app.
- **Contents:** about 15 problems in the four areas (SAT and CSP, graphs, parameterised, numbers
  and sets), each with an encoding, observe rules, a view, at least four known answers, a
  reference and a test on the problem, standard gadgets with properties, and a golden file.
- **The formula view (language):** `view { formula clause(C) lit(C,I,X,S) var(X) pos neg. }`
  draws clauses as rows of literal chips coloured by the witness, groups variables by quantifier
  block, and edits through `editBlock`. The reduction viewer uses it for SAT sources.
- **Acceptance:** all library problems pass; two new examples written against the library only
  (3-SAT to vertex cover, and one new one); the formula view draws and edits `sat3`, `nae3`,
  `qbf`; browser tests for the browser and the view.

## M16 — Parameterised complexity

**Goal:** a W[1]-hardness proof or a kernel can be stated and tested as such.

- **Parameters (language):** `parameter k.` (an instance fact `k(K)`) or
  `parameter { param(N) :- … }` (derived) in a problem.
- **Claims (language):** `parameter <= <expr in k>.` and `size <= <expr in k>.` in a reduction,
  with the size counted in facts or elements per claim; both checked on every instance of a test,
  the parameter bound together with a dependency check on the parameter.
- **FPT growth:** per value of k, the growth of the image's size in n is fitted, and a warning
  says when the exponent grows with k. Evidence, never a verdict.
- **Library and examples:** parameter declarations for the parameterised library problems; a grid
  renderer for grid tiling; multicoloured clique to grid tiling; the Buss kernel for vertex
  cover; `clique_to_mcclique.gdg` gains `parameter <= k.`; a guide page "Parameterised
  reductions and kernels".
- **Acceptance:** the three examples pass; dropping the high-degree rule fails the size bound; a
  reduction that doubles k fails `parameter <= k`; the FPT warning fires on an n^k-sized
  construction and not on the examples.
