# GadgetLab: future directions

2026-11-27, after milestone 13, revised after an interview with the author. A collection of
directions in the author's order of priority, not a plan: each item is a candidate for a later
milestone, whose scope is agreed first (see `CLAUDE.md`). Items marked **(language)** change the
language of spec §3 to §7 and need the author's agreement before they are built.

## Goals

- **Lower the threshold and raise the usefulness** of GadgetLab for all kinds of reductions.
- **Audience:** researchers designing reductions, the author's own work first. Students should
  be able to use the tool on their own later (library, renderers, docs), but course tooling waits.
- **Guarantees:** make bounded evidence much stronger. "Proved for all instances" is not
  pursued for now.
- **AI:** stays outside the app. Language models use the CLI and the AI reference; the app has no
  built-in assistant. Improvements to the CLI's JSON and the AI reference serve that route.
- **Hosting:** the author deploys the app; it is not work for these sessions.

## Where the threshold is today

From writing fourteen examples, the exercise, and the stress test of M13:

1. **Writing the two problems is the largest cost.** A reduction needs a correct encoding of
   both problems, a view, observe rules and often a fragment encoding before the first gadget is
   drawn, and an encoding bug looks like a reduction bug.
2. **Non-graph problems draw poorly.** Formulas, numbers and set systems appear as graphs or in
   the fact table.
3. **Gadgets are found by hand**, by trial and error on the canvas.
4. **Choosing test families takes expertise**, and failing instances are large.
5. **Parameterised reductions have no notion of a parameter**: `clique_to_mcclique.gdg` states
   its fpt claim in comments, and since M13 one `depends` statement.

---

## Status

Built since this list was written: priorities 1 and 2 (M14, M15), 3 (M15: the formula view; M16:
the grid view), 4 (M17), 5 (M16), 6 (M18), and 7 (M20: coverage, shrinking, explanations; M21: generator families). M19 added a
direction the author asked for later: review notes for a loop between the author and an AI
(`help/guide/review.md`). M22 to M24 (`docs/PLAN-M21-M24.md`) did the review loop's polish,
tours for every example (from "Later: students") and a result cache on disk (from "Later:
performance").

## Priorities

### 1. A standard library of problems

**Why:** most reductions go between problems someone has already encoded; this removes the
largest barrier. **Builds on:** includes, the bundled library, `examples/lib/`.

A versioned library, included by name (`include "std:sat3".`), in four areas, all wanted:

| Area | Problems |
| --- | --- |
| SAT and CSP | CNF, 3-SAT, NAE-3-SAT, 1-in-3-SAT, monotone and planar variants, QBF fragments, k-colouring |
| Graphs | independent set, vertex cover, clique, dominating set, Hamiltonian path and cycle, Max-Cut, feedback vertex set |
| Parameterised | k-clique, multicoloured clique, grid tiling, k-path, with the parameter declared (see priority 5) |
| Numbers and sets | subset sum, partition, bin packing, exact cover, 3-dimensional matching, scheduling |

Each library problem has a reviewed encoding, a fragment encoding where needed, observe rules, a
view, named instances with known answers (priority 2), standard gadgets, and is a golden test.
Versions are pinned by fingerprint (spec §3), so a paper can cite exact definitions. The app gets
a library browser: search, see the signature and an instance, add to the project. Where
problems in the library differ only in signature, sharing gadgets between them (spec §13)
becomes worth doing.

### 2. Trustworthy encodings

**Why:** an encoding bug is the most confusing failure, because it surfaces as a reduction
failure. All four parts are wanted. **(language)** for the first two.

- **Known-answer instances:** `instance` blocks with `expect yes.`, `expect no.` and expected
  solution counts, checked on every edit like properties.
- **A brute-force reference:** a short decider, as a Lua function or a second encoding, compared
  with the encoding on every instance of a small generator. Short enough to trust by reading.
- **A problem wizard:** pick a shape (graph, formula, numbers, set system, schedule, grid), name
  the predicates, and get a signature, a view, an encoding skeleton with `% TODO` lines, observe
  rules for the shape, a generator of small instances, and known-answer stubs.
- **Sanity checks** that need the solver: an encoding that never says no (or never yes) on small
  instances, a witness predicate that is never true, a fragment that disagrees with the encoding
  on whole instances.

### 3. A formula view, then other renderers

**Why:** most textbook reductions start from a formula, and non-graph problems are the comfort
gap the author feels most. **Builds on:** the renderer interface of spec §8, `view`.

First a **formula view** for CNF, DNF and QBF: clauses as rows, literals coloured by the
witness, quantifier blocks as columns, editable like the fact table. Then number lists with sums,
set systems as incidence matrices, grids (for grid tiling, see priority 5) and Gantt charts.

### 4. Gadget synthesis

**Why:** gadget design by hand is the craft the tool exists for; finding the gadget
automatically is the natural next step. **Builds on:** contracts, the quantified solver,
saturation encodings.

Given a contract and a **fact schema** (which predicates a gadget may use, over how many
elements, with which numeric ranges), search for the smallest fact set whose relation equals the
contract. The first version is general, for any problem, not only graphs. This is an
exists-forall question (some facts such that the solutions project exactly onto the table),
answered by a counterexample-guided loop: guess facts, compute the relation, add the differing
row as a constraint, repeat. Symmetry breaking over the schema keeps the search small; results
are offered as a new gadget block, which the usual checks then verify.

Precedents: gap gadgets found by linear programming (Trevisan, Sorkin, Sudan and Williamson);
gadget searches for Holant problems (Cai and others).

### 5. Parameterised complexity, first-class

**Why:** the author's research; W[1]-hardness proofs and kernels are reductions with claims the
tool cannot state yet. All four parts are wanted. **(language)**

- **Parameters:** `parameter k.` in a problem names the instance fact that holds the parameter.
- **Parameter bounds:** a test checks that the image's parameter is computed from the source's
  (as `depends k on k.` does since M13) and stays within a declared bound, `k' <= g(k)`.
- **Kernels:** a reduction from a problem to itself with `expect kernel size g(k)`, checked over
  the family against the output size.
- **FPT running time:** measure the image's size (and the expansion time) against
  f(k) · poly(n), and flag claims the data contradicts. This extends the size plot.
- **W-hardness starting points:** multicoloured clique and grid tiling in the library, with their
  standard gadgets and patterns in the guide.

### 6. Write-ups: TikZ and LaTeX

**Why:** results should travel into papers. **Builds on:** the canvas, relation tables, exports.

Export gadget figures as TikZ (with the canvas layout and the view's styles), relation tables
and contracts as LaTeX tables, and a summary of checked lemmas with their statuses ("the OR
gadget satisfies …; checked exhaustively"; "the reduction was tested on 2000 instances").

### 7. Stronger bounded evidence

**Why:** the chosen kind of guarantee: make "Tested (n instances)" mean more. **(language)** for
new options.

- **Coverage:** which gadget relation rows and which witness-map branches the family exercised;
  a row never used is untested. This answers "is my family good enough?", the M13 PLS lesson.
- **Families:** a generator library (random k-CNF near the threshold, planted solutions, all
  graphs up to isomorphism, all formulas up to renaming), balanced yes and no instances, and
  uniform sampling where it matters.
- **Shrinking:** reduce a failing source instance to the smallest one that still fails, then
  show it in the viewer.
- **Explanations** of unrealisable relation rows, from unsatisfiable cores (spec §13).

---

## Later

- **Students:** exercise series, graded assignments with locked blocks, and tours for the nine
  examples without one. Waits until the library, wizard and renderers exist.
- **Performance**, which gadget synthesis will need: multi-shot solving to cut per-call overhead,
  threads via cross-origin isolation, an optional local native clingo, caching across sessions.
- **The CLI and the AI reference** for agents: machine-friendly output for synthesis and
  coverage as they arrive.
- **Further reduction kinds** that did not make the priorities: approximation and gap
  reductions, counting beyond parsimony, multi-query (truth-table) reductions, size claims for
  fine-grained reductions, chains of reductions, and abstract mode and witness maps for
  quantified problems.

## Not pursued for now

| Direction | Why not |
| --- | --- |
| An assistant inside the app | AI stays outside; agents use the CLI and the AI reference |
| Proofs for all instances (reduction schemas, program equivalence) | Bounded evidence, made stronger, is the chosen kind of guarantee |
| Export to proof assistants, certificates | Follows from the previous item |
| A citable public gallery | Papers link to shared projects; not needed now |
| Deploy | The author hosts the app |
