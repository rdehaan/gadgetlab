# The example gallery

The start screen lists twenty complete projects. Each opens with **Open**, and each also has
**Take the tour**: a panel that walks through the project in a handful of steps, in the real
workbench. A tour points out what is special about its example, and most let you break a gadget,
a map or a claim and repair it again. The first five cover the core features; the sixth is a
[review with an AI](review.md) in progress. The next three are further reductions: conflict edges
written with `out/1`, an fpt-reduction without gadgets, and a PSPACE-complete source. The tenth is
the solution of the [exercise](exercise.md), whose tour begins by asking you to build it yourself.
The next five show the [kinds of reductions](reduction-kinds.md) beyond Karp reductions, the next
two are written against the [standard library](library.md), the next two are
[parameterised reductions](parameterised.md), and the last finds its gadgets by
[synthesis](synthesis.md).
A step says what to do and shows **Done ✓** once the check results say that it happened; **Do
it for me** makes the step's edit for you, as an ordinary edit that Undo takes back. Every
example also opens by link, such as `?src=examples/sat3_to_vc.gdg` (see
[Sharing and including files](sharing.md)).

| Example                                                                                         | What it exercises                                                                             |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [3-SAT to 3-colouring](#3-sat-to-3-colouring)                                                   | A contract, a composite with a refinement check, all four witness maps, a test in mode `both` |
| [3-SAT to Vertex Cover](#3-sat-to-vertex-cover)                                                 | A budget: a fragment encoding, a cost summary, combine rules, an accept block                 |
| [Partition to two-machine scheduling](#partition-to-two-machine-scheduling)                     | Numeric parameters, `param/3` in the reduction, the fact table                                |
| [3-SAT to Hamiltonian Cycle](#3-sat-to-hamiltonian-cycle)                                       | A non-local target: hand-written observe rules, a test in mode `concrete`                     |
| [For-all-exists 3-CNF to 2-colouring extension](#for-all-exists-3-cnf-to-2-colouring-extension) | Quantified blocks, the quantified solver, an included library file                            |
| [Reviewing with an AI](#reviewing-with-an-ai)                                                   | Review notes: a proof sketch, rounds, threads with an AI, the hand-off                        |
| [3-SAT to Independent Set](#3-sat-to-independent-set)                                           | Target edges with `out/1`, the `self` child, a deliberately broken reduction                  |
| [Clique to Multicoloured Clique](#clique-to-multicoloured-clique)                               | An fpt-reduction, with no gadgets                                                             |
| [QBF to the alternating colouring game](#qbf-to-the-alternating-colouring-game)                 | PSPACE-complete problems, game trees evaluated in a plain encoding                            |
| [Parsimonious: 4-SAT to 3-SAT](#parsimonious-4-sat-to-3-sat)                                    | `expect parsimonious`, `count(…)` properties, gadget parameters                               |
| [Levin: 3-SAT to 3-colouring](#levin-3-sat-to-3-colouring)                                      | `expect levin`: a forward map that computes the whole colouring                               |
| [PLS: NAE-Max-3SAT/flip to Max-Cut/flip](#pls-nae-max-3satflip-to-max-cutflip)                  | `expect pls`, `witnesses all`, local optima as solutions                                      |
| [Compilability: \*-3UNSAT to clause inference](#compilability-3unsat-to-clause-inference)       | `depends` statements for the fixed part, two coNP problems                                    |
| [PAC: DNF to monotone DNF](#pac-dnf-to-monotone-dnf)                                            | `depends` statements for concepts and examples                                                |
| [3-SAT to vertex cover, from the library](#3-sat-to-vertex-cover-from-the-library)              | `include "std:…"`: problems and gadgets from the standard library                             |
| [Subset sum to partition](#subset-sum-to-partition)                                             | A numeric reduction against the library, with `expect levin`                                  |
| [Multicoloured clique to grid tiling](#multicoloured-clique-to-grid-tiling)                     | Claims about the parameter and size, the growth fit, the grid view                            |
| [Finding gadgets automatically](#finding-gadgets-automatically)                                 | Two synthesis blocks, and the gadgets they found                                              |
| [A kernel for vertex cover](#a-kernel-for-vertex-cover)                                         | A kernel: `size elements <= k*k + k`                                                          |

## 3-SAT to 3-colouring

`sat3_to_col3.gdg` is the worked example. The [tutorial](tutorial.md) goes through its OR
gadget, [Composing gadgets and using stubs](compose.md) through its clause gadget, and
[Writing a reduction and a test](reductions.md) through its reduction.

It has two tests. `tiny` runs all 512 formulas with one variable and three clauses, 42 of them
unsatisfiable. `small` samples 2,000 formulas with three variables and three clauses; all of
them are satisfiable, so `small` alone would say nothing about the no direction.

## 3-SAT to Vertex Cover

Vertex Cover asks for a cover of at most `budget` nodes. A budget is a constraint on the whole
instance, and a gadget is only a piece of a graph. The problem therefore has two encodings:

```gdg excerpt sat3_to_vc.gdg
  encoding {
    { in(X) } :- node(X).
    :- edge(X,Y), not in(X), not in(Y).
    :- budget(K), #count { X : in(X) } > K.
  }
  % a gadget is an open piece of a graph: it has no budget of its own
  fragment {
    { in(X) } :- node(X).
    :- edge(X,Y), not in(X), not in(Y).
  }
```

Gadgets are checked with the `fragment`, and report what they cost as a summary. Ports are
shared with the neighbouring gadgets, so a gadget counts only its inner nodes:

```gdg excerpt sat3_to_vc.gdg
    summary(cost,K) :- K = #count { X : in(X), not port(X) }.
```

The clause gadget is a composite: a triangle whose corners are linked to three literal nodes.
The corners are ports of the triangle, so the triangle does not count them; inside the clause
they are inner nodes, so the clause's `combine` rule has to:

```gdg excerpt sat3_to_vc.gdg
  combine {
    summary(cost,K) :- K = #sum { C,I : child(I, summary(cost,C)) ;
                                  1,J : child(t, state(k(J),in)) }.
  }
```

The refinement check compares this with the cost that `observe` computes on the flattened
graph. Leave the second sum element out (the line `1,J : …` and the `;` before it), and the
composite is Refuted: the tour does exactly that.

The reduction writes the budget into the target instance, and states the same budget at the
level of contracts in its `accept` block. The literal nodes are ports of every gadget that
touches them, so `accept` counts them itself:

```gdg excerpt sat3_to_vc.gdg
  accept {
    :- out(budget(K)), #sum { C,I   : child(I, summary(cost,C)) ;
                              1,X,S : child(v(X), state(S,in)) } > K.
  }
```

The test `tiny` runs all 512 formulas with one variable and three clauses, 42 of them
unsatisfiable, in mode `both`: the flattened graph with the full encoding, and the contracts
with `accept`, give the same answer on every one. The reduction also has all four witness maps,
and a second test, `small`, samples 300 larger formulas; they are all satisfiable.

## Partition to two-machine scheduling

There is little to draw in this example. Open the instance `balanced` and choose **Facts** in
the canvas pane: the fact table has one tab per predicate and one row per fact, and is edited by
keyboard.

The job gadget has an integer parameter, and its fact uses the parameter's name where a number
is expected:

```gdg excerpt partition_to_sched2.gdg
gadget jobg : sched2 {
  params { d = 1. }
  ports  { j. }
  facts  { job(j). dur(j, d). }
}
```

The reduction places one job per item and sets the parameter from the source data:

```gdg excerpt partition_to_sched2.gdg
    place(jobg, j(X))  :- item(X).
    param(j(X), d, W)  :- weight(X,W).
```

Relations are computed per parameter value, so the contract-level program has one relation of
`jobg` for every weight that occurs. A property with a `for` clause checks the gadget for a
range of values:

```gdg excerpt partition_to_sched2.gdg
property job_load on jobg for d in 1..5 {
  forall M in machine: forall L in 0..5: sat(state(j,M), summary(load(M),L)) <-> L = d.
}
```

The summary key `load(M)` is a term: there is one load per machine, and `accept` bounds each
of them by the deadline.

## 3-SAT to Hamiltonian Cycle

Whether the chosen arcs form one cycle through every node is not a local matter: no state of a
gadget's ports says it. This example shows what GadgetLab offers for such a target, and where
it stops.

The witness `next(elem, elem)` has two element arguments, so there are no default observe
rules, and the problem writes its own:

```gdg excerpt sat3_to_hamcycle.gdg
  observe {
    state(P,leaves)  :- port(P), next(P,_).
    state(P,entered) :- port(P), next(_,P).
    state(P,idle)    :- port(P), not next(P,_), not next(_,P).
  }
```

The `fragment` encoding says what the cycle looks like inside a gadget: paths that enter and
leave at ports, visit every inner node, and never close into a cycle of their own. With it, the
gadgets have properties that are exactly the local facts of the textbook proof. They mention
witness atoms directly, which costs one solver call per query:

```gdg excerpt sat3_to_hamcycle.gdg
property seg_detour on seg {
  sat(next(in,a), not next(a,b), next(b,out)) & sat(next(out,b), not next(b,a), next(a,in)).
}
```

There is no contract-level argument, though. Two gadgets that share a port see different arcs
at it, so glued ports do not "agree on their state", and connectivity is a property of the whole
graph. The reduction therefore has no `accept` block and no abstract witness maps, and its
tests say `mode concrete.`: the expanded graph is solved with the full encoding, which is the
ground truth. If you build a composite over such a problem, give it `mode concrete.` as well,
or expect its refinement check to fail, which is the tool telling you the same thing.

The test `tiny` runs all 512 formulas with one variable and three clauses; `small` samples 200
formulas with two variables and three clauses.

## For-all-exists 3-CNF to 2-colouring extension

Both problems of `qcnf2_to_colext2.gdg` are written with quantified blocks and decided by the
nested solver; see [Quantified problems](quantified.md). Its gadgets come from an included
library file, so they are read-only here. The tour deletes the helper vertex `u0` from the
reduction and runs the test again: every no-instance then maps to a yes-instance.

## Reviewing with an AI

`review_sat3_to_is.gdg` is 3-SAT to Independent Set after three rounds of a review between the
author and an AI. The author's proof sketch (S1 to S5) is in the file, each block says which
steps it implements, and threads of questions, a change request and a highlight record the
rounds. Its tour shows the Notes panel, a reply, and the hand-off. See
[Reviewing with an AI](review.md).

## 3-SAT to Independent Set

`sat3_to_is.gdg` places one triangle per clause, and writes the conflict edges between
complementary literals as extra target facts:

```gdg excerpt sat3_to_is.gdg
    out(edge(at(c(C),l(I)), at(c(D),l(J)))) :- lit(C,I,X,pos), lit(D,J,X,neg).
```

At the level of contracts, those edges belong to the implicit child `self`, which holds the
reduction's own facts, just as a composite's own `facts` do. `self` shares the literal nodes with
the triangles, so every gadget counts only its inner nodes in its `size` summary, and `accept`
counts the chosen corners itself.

The file has a second reduction, `broken_no_conflicts`, without the conflict edges. Its test says
`expect yes_to_yes.` and passes. Change it to `expect equivalent.` and run it again: the 18
unsatisfiable formulas fail as "no-instance mapped to a yes-instance".

## Clique to Multicoloured Clique

`clique_to_mcclique.gdg` is a parameterised reduction: k coloured copies of the graph, with an
edge between copies of adjacent nodes of different colours. The parameter is copied, `k' = k`,
and the image has k·n nodes, so it is an fpt-reduction. GadgetLab knows nothing about
parameters; the rules make the claim visible. There are no gadgets at all: the target is
written with `out/1` alone, and the tests run in mode `concrete`. The witness maps colour a
clique's nodes 1..k in their term order, and forget the colours on the way back.

## QBF to the alternating colouring game

`qbf_to_acol.gdg` starts from QBF with any quantifier prefix, which is PSPACE-complete.
[Quantified blocks](quantified.md) fix the number of alternations in the problem, so both
problems here use a plain `encoding` that evaluates the game tree bottom-up. An assignment is a
bit vector, and a node of the tree takes the value of one child or of both:

```gdg excerpt qbf_to_acol.gdg
    val(D,A) :- val(D+1,B), idx(X,D+1), q(X,e), A = B & (2**D - 1).
    val(D,A) :- val(D+1,A), val(D+1,A+2**D), idx(X,D+1), q(X,a), A < 2**D.
```

Grounding is exponential in the number of variables, which is fine for the instances of a test.
The target is a game on a graph: level by level, the owner of a level colours one vertex red or
green, and then the first player must extend the colouring to a proper 3-colouring. Its
encoding guesses one extension per play and evaluates the tree over them; its `fragment` is
plain 3-colouring, so the gadgets of the worked example, in an included library file, keep
their relations. The reduction is the one of the 2-colouring extension example, with a level
per variable.

## Parsimonious: 4-SAT to 3-SAT

`sat4_to_sat3.gdg` splits a four-literal clause (l1 | l2 | l3 | l4) with a new variable y. The
textbook split, (y | l1 | l2) and (-y | l3 | l4), leaves y free when both halves are true. This
one defines y as l1 | l2 in three clauses, so y is a function of the inputs. The property
`split4_unique` states it with `count(…) <= 1`, and the test runs with
`expect parsimonious, levin.` The literal signs are gadget parameters, which the reduction sets
with `param/3`, and a property sweeps them. The textbook split is the second reduction,
`naive_split`. Its test passes as a Karp reduction; change its `expect` to `parsimonious` and it
fails on most satisfiable instances.

## Levin: 3-SAT to 3-colouring

`sat3_to_col3_levin.gdg` is the worked example with a total forward map. It colours the palette,
the literal vertices and the inner vertices `x`, `y` and `out` of each OR gadget, from a lookup
table per input state. `expect levin.` checks that the derived colouring, and nothing else, is a
proper 3-colouring of the image. The worked example's partial map fails this check on every
satisfiable instance.

## PLS: NAE-Max-3SAT/flip to Max-Cut/flip

`naeflip_to_cutflip.gdg` is the reduction of Schäffer and Yannakakis. Both encodings accept
exactly the local optima under single flips. A clause on three variables becomes a triangle with
its weight on every edge, which cuts twice the weight when the clause is satisfied; a clause on
two variables becomes one edge of twice the weight. Edges are elements, so the edges of two
triangles on the same pair of variables stay apart. The test uses `expect pls.` and
`witnesses all.`: every local optimum of every image maps back to a local optimum of the formula.
Give the two-variable clause's edge the plain weight, and the test finds local optima of the cut
that are not local optima of the formula.

## Compilability: \*-3UNSAT to clause inference

`unsat_to_ci.gdg` follows Cadoli, Donini, Liberatore and Schaerf. The source's fixed part is
only the number of variables; its varying part is a CNF. The target's fixed part is a CNF F_n
with one clause (c_p | p) for every short clause p over n variables; its varying part is the
query clause made of the c_p for the clauses p of the source. Both problems are coNP-complete,
and each is written with a `forall` block. `depends var, clause, lit on dim.` states that F_n
depends on n alone, and the test checks it on every pair of instances with the same n.

## PAC: DNF to monotone DNF

`dnf_to_mdnf.gdg` is a prediction-preserving reduction. An instance is a DNF concept and an
example; the reduction doubles the variables into p(x) and n(x), maps the example to an
assignment of both, and maps a literal -x to n(x). Three `depends` statements say that the
image of the concept depends on the concept, and the image of the example on the example, and
the test runs every concept of two terms over two variables with every example. Terms
correspond one to one, so the reduction is also parsimonious and a Levin reduction.

## 3-SAT to vertex cover, from the library

`sat3_to_vc_std.gdg` is the reduction of `sat3_to_vc.gdg` with nothing but the reduction and its
test written out: `include "std:sat3".` and `include "std:vc".` bring both problems with their
known answers, references and tests on the problems, and the gadgets `vc_edge`, `vc_tri` and
`vc_clause` with their properties. The reduction glues the `a` end of a variable's edge to the
clauses where it occurs positively and the `b` end where it occurs negatively, sets the budget
`k` to n + 2m, and checks it at the contract level in `accept`. The test runs all 512 formulas
with one variable and three clauses. See [The standard library](library.md).

## Subset sum to partition

`subsetsum_to_partition.gdg` reduces `std:subsetsum` to `std:partition`, with no gadgets. With
S the total size and T the target, it adds an item `big` of weight S + T and an item `small` of
weight 2S − T; a target above S is mapped to a single item of weight 1, a no-instance. Its test
runs every instance with three items of size 1 to 3 and a target from 0 to 8, with
`expect levin` and `witnesses all`: the forward map puts the chosen items beside `small`. A
second test takes four items from the library's generator `std:gen_subsetsum`, `up to renaming`
and `balance`d: 84 instances, half of them yes (see [Families of instances](families.md)).

## Multicoloured clique to grid tiling

`mcclique_to_gridtiling.gdg` is Marx's reduction, the starting point of many W[1]-hardness
proofs: row i of a k × k grid chooses a node of colour i, column j a node of colour j, and cell
(i, j) allows the pairs of adjacent nodes. It claims `parameter <= k.` and
`size elements <= k*k.`, and its tests also fit the growth of the image in n per value of k. The
image of an instance opens as a grid in the reduction viewer. See
[Parameterised reductions and kernels](parameterised.md).

## A kernel for vertex cover

`vc_kernel.gdg` is the Buss kernel, a reduction from `std:vc` to itself: nodes of degree more
than k are taken, isolated nodes dropped, and an image with more than k'·k edges replaced by a
fixed no-instance. Its claims `parameter <= k.` and `size elements <= k*k + k.` hold on every
graph with four nodes and k from 0 to 3.

## Finding gadgets automatically

`col3_synthesis.gdg` searches for the variable and the OR gadget of 3-SAT to 3-colouring from
their properties, over `std:col3`. The variable gadget needs no inner node and three edges; the OR
gadget two inner nodes and five edges, the smallest within its schema. The gadgets the searches
found are inserted below them and checked as usual, and the golden file records the searches'
results. See [Finding gadgets automatically](synthesis.md).
