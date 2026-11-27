# Writing witness maps

A correctness proof of a reduction says how a solution of the source becomes a solution of the
target, and back. **Witness maps** state those two constructions as clingo programs, and every
test checks them on the witnesses it finds.

```gdg
reduction sat3_to_col3 : sat3 -> col3 {
  rules {
    place(palette, pal).
    place(varg, v(X))    :- var(X).
    place(clause3, c(C)) :- clause(C).
    glue((v(X),S), (c(C),in(I))) :- lit(C,I,X,S).
    glue((G,K), (pal,K)) :- place(_,G), G != pal, K = (t;f;base).
  }
  forward abstract {
    st(v(X), state(pos,tt)) :- true(X).
    st(v(X), state(pos,ff)) :- var(X), not true(X).
  }
  backward abstract {
    true(X) :- st(v(X), state(pos,tt)).
  }
  forward concrete {
    wit(col(at(pal,t),r)). wit(col(at(pal,f),g)). wit(col(at(pal,base),b)).
    wit(col(at(v(X),pos),r)) :- true(X).
    wit(col(at(v(X),pos),g)) :- var(X), not true(X).
  }
  backward concrete {
    true(X) :- var(X), wit(col(at(v(X),pos),C)), wit(col(at(pal,t),C)).
  }
}
```

## The four blocks

A reduction may carry any of the four. Each must have exactly one answer set per input.

| Block | Sees as facts | Derives | Checked in |
| --- | --- | --- | --- |
| `forward concrete` | source instance, source witness, `place/2` | `wit(A)`, `nowit(A)`: target witness atom `A` must be true, or false | concrete mode |
| `forward abstract` | source instance, source witness, `place/2` | `st(I,A)`, `nost(I,A)`: interface atom `A` of instance `I` must hold, or not | abstract mode |
| `backward concrete` | source instance, `place/2`, the target witness as `wit(A)` facts, `rep/2` | source witness atoms | concrete mode |
| `backward abstract` | source instance, `place/2`, the chosen interface states as `st(I,A)` facts | source witness atoms | abstract mode |

All four also see the sort facts of both problems.

## What is checked

- **Forward maps are partial.** A proof usually fixes the port states and only claims that the
  inside of each gadget can be completed. The check passes if the target has a solution in which
  every `wit` or `st` atom holds and no `nowit` or `nost` atom does. Otherwise the failure reads
  **forward map not extendable**.
- **Backward maps are total.** The derived atoms are the whole source witness, with every other
  witness atom false. The check passes if that is a solution of the source instance. Otherwise
  the failure reads **backward map not a solution**.

For each yes-instance, the test draws up to `witnesses` source witnesses and as many target
witnesses, with randomised solver heuristics and the test's seed. In abstract mode a target
witness is one chosen interface state per placed gadget.

## Naming target elements

Inside `wit` and `nowit`, element `e` of placed instance `I` is `at(I, e)`. An element inside a
nested composite is `at(I, at(J, e))`. Glued elements have several such names, and any of them
may be used:

- In `forward concrete`, each name is resolved to the element it denotes.
- In `backward concrete`, each target witness atom is supplied once per combination of names of
  its elements. So `wit(col(at(v(X),pos),C))` matches whichever instance the element was named
  after. `rep(N, R)` relates every name `N` to the representative `R` of its element.
- If that expansion would exceed 200,000 facts, only representative-named facts are supplied,
  and the test says that the block must use `rep/2`.

A name that denotes no element of the target is reported as an error on that instance.

## Reading a failure

Open the failing row in the results table. It shows the witness the map was applied to and the
atoms it derived. **Paint in the viewer** paints the input witness on one side of the
[reduction viewer](reductions.md#the-reduction-viewer) and the derived atoms on the other.

A typical slip is a swapped state. With `tt` and `ff` exchanged in `forward abstract` above, the
map asks for the complement of a satisfying assignment, and the test reports "forward map not
extendable (abstract)" with the derived `st` atoms.

Witness maps are not available when either problem has quantified blocks (lint L11).

Next: [Kinds of reductions](reduction-kinds.md): Levin, parsimonious, PLS, compilability and
prediction-preserving reductions.
