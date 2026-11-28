# The standard library

Most reductions go between problems someone has already encoded. The standard library holds
them, checked: every problem comes with known answers, a reference decider and a test on the
problem (see [Writing a problem you can trust](trust.md)), and the usual targets come with their
standard gadgets. A reduction between two library problems starts with two `include` lines:

```gdg excerpt sat3_to_vc_std.gdg
include "std:sat3".
include "std:vc".
```

## Including a library problem

- `include "std:<name>".` loads the library file of that name. Like any include it comes
  directly after the version line, its blocks are read-only, and they share the project's single
  namespace.
- The library is bundled with the app and the command-line checker, so it works offline. It is
  versioned with the app, and the fingerprint of every check covers the included text: a project
  states exactly which definitions it used.
- **Library** in the toolbar opens the library browser: the problems by area, a search, each
  problem's signature, a known-answer instance, its gadgets and properties, and **Add to
  project**, which writes the `include` line.
- Every block of a library file is named after its problem: `col3`, `col3_palette`,
  `col3_or2_iff`, `vc_clause`. So several library problems can be included together without
  clashes, and your own blocks should avoid these prefixes.

The included problems' known answers and tests are checked with your project: known answers on
edit, tests when you run them (they are quick). The examples `sat3_to_vc_std.gdg` and
`subsetsum_to_partition.gdg` in the gallery are written against the library only.

## What is in it

| Name | Problem | Instance signature | Witness | Gadgets |
| --- | --- | --- | --- | --- |
| `std:cnf` | SAT for CNF formulas of any width | `var(elem). clause(elem). lit(elem, elem, sign).` | `true(elem).` | |
| `std:sat3` | 3-SAT | `var(elem). clause(elem). lit(elem, int, elem, sign).` | `true(elem).` | |
| `std:nae3` | NAE-3-SAT | as `sat3` | `true(elem).` | |
| `std:oneinthree3` | 1-in-3-SAT | as `sat3` | `true(elem).` | |
| `std:qcnf2` | for-all-exists 3-CNF | `avar(elem). evar(elem). clause(elem). lit(elem, int, elem, sign).` | `true(elem).` | |
| `std:col3` | 3-colouring | `node(elem). edge(elem, elem).` | `col(elem, color).` | palette, variable, OR, clause |
| `std:indset` | independent set of size at least k | `node(elem). edge(elem, elem). k(int).` | `in(elem).` | |
| `std:vc` | vertex cover of size at most k | `node(elem). edge(elem, elem). k(int).` | `in(elem).` | edge, triangle, clause |
| `std:clique` | clique of size k | `node(elem). edge(elem, elem). k(int).` | `in(elem).` | |
| `std:domset` | dominating set of size at most k | `node(elem). edge(elem, elem). k(int).` | `in(elem).` | |
| `std:hamcycle` | directed Hamiltonian cycle | `node(elem). arc(elem, elem).` | `next(elem, elem).` | |
| `std:mcclique` | multicoloured clique | `node(elem). edge(elem, elem). colour(elem, int). k(int).` | `in(elem).` | |
| `std:gridtiling` | grid tiling | `cell(elem). coord(elem, int, int). option(elem, int, int).` | `pick(elem, int, int).` | |
| `std:subsetsum` | subset sum | `item(elem). size(elem, int). target(int).` | `in(elem).` | |
| `std:partition` | partition | `item(elem). weight(elem, int).` | `left(elem).` | |
| `std:x3c` | exact cover by 3-sets | `element(elem). set(elem). member(elem, elem).` | `chosen(elem).` | |

Bounds are instance facts named `k`, so that a reduction writes them with `out(k(…))`. Problems
with a global constraint (a bound, connectivity) have a `fragment` without it, and their gadgets
report costs as summaries, as in `std:vc`. The SAT problems are drawn by the formula view.

## Instance generators

The library also has generators of instance families (M21). A test uses one with
`instances from std:<name> with … .`, without an include line; see
[Families of instances](families.md).

| Generator | Family | For | Constants |
| --- | --- | --- | --- |
| `std:gen_3cnf` | 3-CNF formulas, three distinct variables per clause | `sat3`, `nae3`, `oneinthree3` | `n = 5, m = 21` |
| `std:gen_3cnf_planted` | satisfiable 3-CNF formulas with a planted solution | `sat3` | `n = 5, m = 21` |
| `std:gen_cnf` | CNF formulas with at most k literals per clause | `cnf` | `n = 2, m = 2, k = 3` |
| `std:gen_graph` | every graph on n nodes | `col3` | `n = 4` |
| `std:gen_graph_k` | every graph on n nodes, with k from kmin to kmax | `indset`, `vc`, `clique`, `domset` | `n = 4, kmin = 1, kmax = 3` |
| `std:gen_digraph` | every directed graph on n nodes, no loops | `hamcycle` | `n = 3` |
| `std:gen_subsetsum` | n items, sizes 1 to wmax, a target 0 to tmax | `subsetsum` | `n = 3, wmax = 3, tmax = 6` |
| `std:gen_partition` | n items, weights 1 to wmax | `partition` | `n = 4, wmax = 3` |
| `std:gen_x3c` | m three-element sets over 3q elements | `x3c` | `q = 2, m = 3` |

## The formula view

A problem's view may declare a formula renderer with one line:

```gdg
problem sat3 {
  sorts    { sign = {pos, neg}. }
  instance { var(elem). clause(elem). lit(elem, int, elem, sign). }
  witness  { true(elem). }
  encoding {
    { true(X) } :- var(X).
    ok(C) :- lit(C,_,X,pos), true(X).
    ok(C) :- lit(C,_,X,neg), not true(X).
    :- clause(C), not ok(C).
  }
  view {
    formula clause(C) lit(C,I,X,S) var(X) pos neg.
  }
}
```

The line names the clause predicate, the literal predicate (with the clause, the variable and
the sign as arguments, and optionally an integer position), one or more variable predicates,
and the two sign values. With several variable predicates, as `avar(X) evar(X)` in `std:qcnf2`,
the variables are grouped in that order, one group per quantifier block.

The canvas of an instance then has a **Formula** tab, shown first: one row per clause with its
literals as chips. **Solve** colours each literal true or false by the solution and marks the
satisfied clauses; arrow buttons step through the solutions. Click a literal to flip its sign,
**+ literal** to add one, **+ clause** and **+ variable** to extend the formula, and × or
**remove** to delete. Every edit is an ordinary text edit of the `facts` block, undone with
Ctrl+Z like any canvas edit, and facts written by rules are locked. The reduction viewer draws a
source with a formula view as a formula, with the source witness painted; a link switches it to
the graph.

Next: [Properties and contracts](properties.md).
