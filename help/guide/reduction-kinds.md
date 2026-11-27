# Kinds of reductions

A test checks a Karp reduction by default: a source instance is a yes-instance exactly when its
image is. Many proofs claim more. A reduction may preserve the number of solutions, map
solutions in both directions, map local optima back, or compute part of the image from part of
the source only. GadgetLab checks each of these claims on the instances of a test. You state
the claim with the test's `expect` option or with `depends` statements in the reduction.

| Kind                        | What the proof claims                                                    | How to state it                                     | Example                  |
| --------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------- | ------------------------ |
| Karp (many-one)             | yes iff yes                                                              | `expect equivalent.` (the default)                  | every gallery example    |
| Parsimonious                | as many solutions on both sides                                          | `expect parsimonious.`, `count(…)` in properties    | `sat4_to_sat3.gdg`       |
| Levin                       | witness maps in both directions                                          | `expect levin.` with both concrete witness maps     | `sat3_to_col3_levin.gdg` |
| PLS (total search)          | every solution of the image maps back to a solution of the source        | `expect pls.` with a backward map, `witnesses all.` | `naeflip_to_cutflip.gdg` |
| Compilability (nu-comp)     | the fixed part of the image depends only on the fixed part of the source | `depends … on ….`                                   | `unsat_to_ci.gdg`        |
| Prediction-preserving (PAC) | examples and concepts are mapped separately                              | `depends … on ….`, one statement per part           | `dnf_to_mdnf.gdg`        |
| Parameterised (fpt)         | the new parameter depends only on the old one                            | the parameter is a fact: `depends k on k.`          | `clique_to_mcclique.gdg` |

`expect` takes several values separated by commas, such as `expect parsimonious, levin.` A
reduction may have any number of `depends` statements, and every test of the reduction checks
them all.

For an fpt-reduction, `depends k on k.` checks that the new parameter is computed from the old
one alone. That it is bounded by a function of the old one stays in your proof, as does the
running time.

A test checks properties of the mapping on the instances it runs. It does not check that the
reduction runs in polynomial time, or that the image or the maps have polynomial size. Those
claims stay in your proof.

## Parsimonious reductions

A parsimonious reduction maps each instance to one with exactly as many solutions. It is the
standard reduction between counting problems (#P). With `expect parsimonious.` a test also counts
the solutions of each source instance and of its image, and compares the two numbers.

```gdg excerpt sat4_to_sat3.gdg
test counts on sat4_to_sat3 {
  instances {
    var(x(1..2)).  clause(a;b;c).
    1 { size(C,1..4) } 1 :- clause(C).
    1 { lit(C,I,X,S) : var(X), sign(S) } 1 :- size(C,N), I = 1..N.
  }
  sample 300 seed 4.
  expect parsimonious, levin.
}
```

- A **solution** is an answer set of the problem's `encoding` projected onto its witness
  signature. Two answer sets that differ only in helper atoms are one solution. So declare in
  `witness` exactly what counts as a solution.
- A test counts every solution, one solver call per side, so keep instances small.
- A yes-instance whose numbers differ fails with **numbers of solutions differ**. The instance
  table shows the numbers in brackets after each answer, as in `yes (1)` and `yes / yes (2)`.
- Counting runs at the concrete level, so it needs mode `concrete` or `both` (lint
  [L16](lint.md#l16)).

The local lemma behind a parsimonious reduction is that each gadget's inner elements are
determined by its port states. `count(literals)` in a property states it. It is the number of
solutions of the gadget that satisfy the literals:

```gdg excerpt sat4_to_sat3.gdg
property split4_unique on split4 {
  forall A, B, C, D in {tt, ff}:
    count(state(in(1),A), state(in(2),B), state(in(3),C), state(in(4),D)) <= 1.
}
```

`count(…)` is an integer, so it can be compared and computed with, as in `2 * count(…) = 4`. It
counts the solutions of the gadget's facts, so it is not available on a stub or on the abstract
side of a composite. Some reductions multiply the number of solutions by a known factor; a
3-colouring, for example, can permute its colours in 6 ways. GadgetLab cannot check such a factor
on whole instances. Check it on the gadgets with `count(…)`.

The example keeps the textbook split of a long clause beside the parsimonious one. That split
is a correct Karp reduction, and its test passes with `expect equivalent.` With
`expect parsimonious.` it fails, because the split variable is free when both halves of the
clause are true.

## Levin reductions

A Levin reduction is a Karp reduction with polynomial-time maps between solutions in both
directions: forward from a solution of the source to a solution of the image, and backward.
Write both as [witness maps](witness-maps.md), and test with `expect levin.`

An ordinary forward map is partial. It fixes some witness atoms, and the check passes if some
solution of the target agrees with them. That fits proofs that say "the gadgets can be
completed". A Levin reduction needs the whole solution. With `expect levin.` the atoms that
`forward concrete` derives are taken as the complete target witness, every other witness atom
false, and they must solve the target. A forward map that leaves inner vertices to the solver
fails with **forward map not a solution**.

```gdg excerpt sat3_to_col3_levin.gdg
    % the inputs and the output of the two OR gadgets of a clause
    in(C,o1,A,B) :- lv(C,1,A), lv(C,2,B).
    in(C,o2,A,B) :- out(C,o1,A), lv(C,3,B).
    out(C,K,O) :- in(C,K,A,B), or(A,B,O).
    % x and y differ from each other, from the output, and from a and b
    xy(tt,tt,g,b). xy(tt,ff,g,b). xy(ff,tt,b,g). xy(ff,ff,r,b).
    wit(col(at(c(C),at(K,x)),X)) :- in(C,K,A,B), xy(A,B,X,_).
    wit(col(at(c(C),at(K,y)),Y)) :- in(C,K,A,B), xy(A,B,_,Y).
    wit(col(at(c(C),at(K,out)),Col)) :- out(C,K,O), colour(O,Col).
```

- `expect levin` needs `forward concrete` and `backward concrete` (lint [L16](lint.md#l16)).
- Gadget internals are named as usual: `at(c(C),at(o1,x))` is vertex `x` of the OR gadget `o1`
  inside the clause gadget `c(C)`. Any name of a glued element works.
- A lookup table per input state, such as `xy/4` above, is the easiest way to write the
  internals.

## PLS reductions and other total search problems

In PLS, a problem has a cost function and a neighbourhood, and its solutions are the local
optima. Every instance has one. A PLS reduction maps an instance x to f(x), and maps every local
optimum of f(x) back to a local optimum of x.

To model it, write an encoding whose solutions are exactly the local optima. For a flip
neighbourhood, compute the gain of each flip with `#sum` and forbid a positive gain:

```gdg excerpt naeflip_to_cutflip.gdg
    % flipping X satisfies C if X agrees with the others, and breaks C if it is the odd one out
    gain(X,G) :- var(X), G = #sum { W,C : in(C,X), w(C,W), agree(C,X) ;
                                    -W,C : in(C,X), w(C,W), not agree(C,X), not split(C,X) }.
    % a local optimum: no flip gains
    :- gain(X,G), G > 0.
```

Then the claim of the reduction is its backward map, and `expect pls.` checks it:

- every source instance has a solution, or the test fails with **source instance without a
  solution**. That failure means your encoding is wrong, because local optima always exist;
- each image has a solution;
- the backward map (`backward concrete` or `backward abstract`, lint [L16](lint.md#l16)) turns
  each solution of the image into a solution of the source. Otherwise the test fails with
  **backward map not a solution**.

By default a test tries 20 solutions of each image. Add `witnesses all.` to try every local
optimum: the claim is about all of them.

```gdg excerpt naeflip_to_cutflip.gdg
  sample 300 seed 7.
  expect pls.
  witnesses all.
  mode concrete.
}
```

Local optimality is a condition on the whole instance: the gain of a flip sums over everything
at a variable. So give the target a `fragment` encoding without it, let gadgets report local
quantities as summaries (the example's triangle reports its cut weight), state the gadget lemma
as a property over that summary, and test in mode `concrete`.

Weighted edges need care when gadgets share ports. Duplicate facts vanish when ports are glued,
so two gadgets that each write `edge(a,b,1)` leave one edge of weight 1. The example makes edges
elements, `edge(e)` with `end(e,X)` and `wt(e,W)`, so that every gadget's edges stay its own.

The same check fits other classes of total search problems, such as PPAD or PPA. Write an
encoding whose solutions are the solutions of the search problem. The reduction then needs
only the backward map.

## Compilability reductions

In the compilability framework of Cadoli, Donini, Liberatore and Schaerf, an instance is a pair
(x, y). The fixed part x is known in advance and may be preprocessed at any cost. The varying
part y comes later. A nu-comp reduction maps (x, y) to (f1(x, |y|), g(f2(x, |y|), y)), so the
fixed part of the image may depend only on the fixed part of the source and on the size of the
varying part.

Put each part in its own instance predicates. Then say which part of the image depends on what:

```gdg excerpt unsat_to_ci.gdg
  depends var, clause, lit on dim.
  depends query on clause, lit.
```

`depends T1, T2 on S1, S2.` says that the image restricted to the target predicates T1, T2 is a
function of the source restricted to S1, S2. After all instances have run, a test groups them
by their source facts over S1, S2. Within a group, every image must have the same facts over T1,
T2. Otherwise the instance fails with **image depends on more than declared**, and the message
lists the facts that differ. `depends T on nothing.` says that T is the same for every instance.

- **The size of the varying part** is part of what f1 may read. Make a bound on it a fact of the
  fixed part, as `dim(n)` in the example, where the formula's variables are 1 to n. Then
  `depends … on dim.` states exactly what nu-comp reductions allow.
- **A check needs groups.** Only groups with two or more instances test a statement. The summary
  lists, for each statement, the groups compared and the instances that differ. The message says
  when a statement was not exercised. Write generators with a small fixed part and many varying
  parts.
- **Names count.** The facts are compared as written. An element of the fixed part named after
  an element of the varying part makes the fixed part depend on it.
- `depends` works with quantified problems. Both problems of the example are coNP-complete, and
  each is written with a `forall` block.

## Prediction-preserving (PAC) reductions

In PAC learning, a concept class reduces to another (Pitt and Warmuth) if examples map by f
and concepts map by g, separately, such that x belongs to c iff f(x) belongs to g(c). Model the
class as a membership problem: an instance is a concept and an example, and it is a
yes-instance iff the example belongs to the concept. Then state the separation with one
`depends` statement per part:

```gdg excerpt dnf_to_mdnf.gdg
  depends var on var.
  depends term, has on term, lit, var.
  depends val on val, var.
```

`var` is the dimension n: both maps may read it. A generator that runs every concept with every
example, here with `limit 0.`, tests both statements on every group.

## What is not covered

- **Approximation-preserving and gap reductions** need costs and optima, which are out of
  scope. A test can still check a gap claim one threshold at a time, as a decision problem with
  a budget (see `sat3_to_vc.gdg`).
- **Turing and truth-table reductions** make several queries to the target. A test expands one
  image per source instance.
- **Counting reductions up to a computable factor**, and other reductions between counting
  problems beyond parsimonious ones, are not checked on whole instances. Use `count(…)` on the
  gadgets.

Next: [Quantified problems](quantified.md).
