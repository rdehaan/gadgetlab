# The example gallery

The start screen lists nine complete projects. Each opens with **Open**; the first five also
have **Take the tour**: a panel that walks through the project in a handful of steps, in the
real workbench. The next three have no tour; they are there to play with. The last is the solution of the
[exercise](exercise.md).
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
| [3-SAT to Independent Set](#3-sat-to-independent-set)                                           | Target edges with `out/1`, the `self` child, a deliberately broken reduction                  |
| [Clique to Multicoloured Clique](#clique-to-multicoloured-clique)                               | An fpt-reduction, with no gadgets                                                             |
| [QBF to the alternating colouring game](#qbf-to-the-alternating-colouring-game)                 | PSPACE-complete problems, game trees evaluated in a plain encoding                            |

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
