# Tutorial: the OR gadget

This tutorial uses the worked example `sat3_to_col3.gdg`. Open it from the start screen and
click **or2** in the project tree.

## 1. Read the gadget

This is an excerpt of the file: the problem without its `view` block, and the gadget without
its properties.

```gdg
gadgetlab 1

problem col3 {
  sorts    { color = {r, g, b}. }
  instance { node(elem). edge(elem, elem). }
  witness  { col(elem, color). }
  encoding {
    1 { col(N,C) : color(C) } 1 :- node(N).
    :- edge(X,Y), col(X,C), col(Y,C).
  }
  observe {
    state(P,tt) :- port(P), col(P,C), col(t,C).
    state(P,ff) :- port(P), col(P,C), col(f,C).
    state(P,bb) :- port(P), col(P,C), col(base,C).
  }
}

gadget or2 : col3 {
  ports { a. b. out. t. f. base. }
  facts {
    node(a;b;out;x;y;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(a,x). edge(b,y). edge(x,y). edge(x,out). edge(y,out).
  }
}
```

- The problem `col3` is 3-colouring. Its `observe` rules name the colour of each port relative
  to the palette ports `t`, `f` and `base`: `tt` (the colour of `t`, true), `ff` (false) or `bb`
  (base). The triangle `t`, `f`, `base` takes three different colours, so these names are
  always defined, and swapping colours changes no state: the relation counts colourings up to
  symmetry.
- The gadget `or2` is a graph with six ports. Its **interface relation** is the set of port
  states that some proper colouring realises.

## 2. Watch the relation

The results panel shows 21 rows. Untick `t`, `f` and `base` above the table: those columns are
always `tt`, `ff` and `bb`, so hiding them leaves the states of `a`, `b` and `out`.

Tick **inputs/outputs**, then mark `a` and `b` as inputs. For each input combination, the table
now lists the achievable states of `out`. With `a = ff` and `b = ff`, `out` is forced to be
`ff`. With exactly one true input, `out` is not determined: `or2` is not a functional OR, but it is
enough for the reduction.

To see why a row exists, click ◉ in front of it: a colouring with that interface state is
painted on the canvas above the text, and the arrow keys show further ones. Or turn on
**Explore**, click `a` and `b`, and pin `state(a,ff)` and `state(b,ff)`: the canvas shows that
`out` can no longer be true. [Drawing a gadget](canvas.md) covers the canvas.

## 3. Check a property

The property `or2_iff` says that `out` can be true exactly when some input is true:

```gdg
gadgetlab 1

problem col3 {
  sorts    { color = {r, g, b}. }
  instance { node(elem). edge(elem, elem). }
  witness  { col(elem, color). }
  encoding {
    1 { col(N,C) : color(C) } 1 :- node(N).
    :- edge(X,Y), col(X,C), col(Y,C).
  }
  observe {
    state(P,tt) :- port(P), col(P,C), col(t,C).
    state(P,ff) :- port(P), col(P,C), col(f,C).
    state(P,bb) :- port(P), col(P,C), col(base,C).
  }
}

gadget or2 : col3 {
  ports { a. b. out. t. f. base. }
  facts {
    node(a;b;out;x;y;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(a,x). edge(b,y). edge(x,y). edge(x,out). edge(y,out).
  }
}

property or2_iff on or2 {
  forall A, B in {tt, ff}:
    sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).
}
% expect: or2=ok or2_iff=verified
```

It shows **Verified**: all four input combinations were checked against the relation table.

## 4. Break it

On the canvas, click the edge between `x` and `y` and press Delete (or delete `edge(x,y).` in
the editor: it is the same edit). After a short pause the relation is recomputed,
and `or2_iff` turns **Refuted**. Its counterexample shows the binding `A = ff, B = ff`. The
query `sat(state(a,ff), state(b,ff), state(out,tt))` is now true, and the panel shows a witness:
an interface state where both inputs are false and the output is true. **Paint** shows a
colouring with that state on the canvas.

The contract `or2_spec` is refuted too. Its diff lists the rows that are now realisable but not
allowed.

## 5. Fix it, and freeze the relation

Press **Undo** (or Ctrl+Z). Both checks are Verified again, straight from the result cache.

Press **Freeze as contract** under the relation table. GadgetLab inserts a `table` contract
holding the current 21 rows, named `or2_frozen`. From now on, any edit that changes the relation
of `or2` refutes this contract. It works as a regression test while you rework a gadget.

## 6. Run the end-to-end test

The gadgets are pieces; the reduction puts them together. Click **sat3_to_col3** in the project
tree. Its `rules` block places one `palette`, one `varg` per variable and one `clause3` per clause,
glues them along the literals, and glues every instance's `t`, `f` and `base` to the palette.

Now click the test **tiny**, and press **Run test**. Tests never run by themselves. This one
runs the reduction on all 512 formulas with one variable and three clauses, decides the formula
and the graph, and compares the answers; 42 of the formulas are unsatisfiable, so both
directions are exercised. It takes up to a minute, the rows appear as they finish, and its
status then reads
**Tested (512 instances)**. That wording is deliberate: a test is evidence, not proof.

The test **small** draws 2,000 larger formulas and takes about a minute. A sample is not
uniform: all 2,000 are satisfiable, and the status message says that the no direction was not
exercised.

To see a test fail, delete `edge(x,y).` from `or2` again and run `tiny` once more. It is
Refuted. Without that edge `or2` no longer forces its output, so every graph becomes
3-colourable: the 42 unsatisfiable formulas fail as **no-instance mapped to a yes-instance**,
and many satisfiable ones fail as **backward map not a solution**, because the colouring no
longer encodes a satisfying assignment. Deleting an edge only removes constraints, so it cannot
turn a yes-instance into a no-instance. The failing instances are listed first; each opens in
the reduction viewer with **View** and can be saved as an `instance` block with **Save**. Undo
to repair the gadget.

The same steps are a guided tour: on the start screen, press **Take the tour** on the first
example.

Next: [Exercise: a reduction from scratch](exercise.md), which builds a new reduction from a
blank project, or [Properties and contracts](properties.md).
