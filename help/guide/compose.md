# Composing gadgets and using stubs

A **composite** is a gadget built from instances of other gadgets. Its ports are glued together,
and some of them are exposed as the composite's own ports. A composite is itself a gadget, so
composites nest to any depth. This page shows how to build one, how GadgetLab evaluates it, and
how to design top-down with **stubs**.

```gdg
gadget clause3 : col3 composite {
  ports { in(1). in(2). in(3). t. f. base. }
  parts {
    place(or2, o1). place(or2, o2).
    glue((o1,out), (o2,a)).
    expose((o1,a), in(1)). expose((o1,b), in(2)). expose((o2,b), in(3)).
    expose((O,K), K) :- O = (o1;o2), K = (t;f;base).
  }
  facts {
    edge(t,f). edge(f,base). edge(t,base).
    edge(at(o2,out), f). edge(at(o2,out), base).
  }
}
```

## The parts block

`parts` is a clingo program with exactly one answer set. GadgetLab reads four predicates from
it:

| Atom | Meaning |
| --- | --- |
| `place(G, I)` | An instance named `I` of gadget `G` |
| `glue((I1,P1), (I2,P2))` | Port `P1` of `I1` and port `P2` of `I2` are the same element |
| `expose((I,P), Q)` | Port `P` of `I` is port `Q` of the composite |
| `param(I, K, V)` | Instance `I` gets the value `V` for its parameter `K` |

Ground facts are what you draw on the canvas. Rules are how regular structures are written, for
example a chain of `n` instances, or the six exposures of the palette ports above.

A composite may also have a `facts` block. In it, `at(I, P)` names port `P` of child `I`, a
port name of the composite stands for itself, and any other constant is a new element of the
composite. Here the composite adds a palette triangle and forces the final output to be true.

## Two ways to evaluate a composite

A composite has two relations, and GadgetLab can compare them.

**Concrete: flattening.** Every child is replaced by its facts, recursively. Element `e` of
instance `I` becomes `at(I, e)`; nesting gives `at(I, at(J, e))`. Glued and exposed ports become
one element, named after the composite's port if there is one, else after the least member in
clingo's term order. Then the relation is computed as for a concrete gadget, with the
composite's `observe` rules.

**Abstract: joining relations.** Every child is replaced by the relation that stands for it:

- a concrete gadget, by its own relation;
- a composite, by its abstract relation, or by its concrete one in `mode concrete.`;
- a stub, by its exact contract.

The composite's relation is then the join of these tables on equal state at glued ports. The
composite's ports inherit the states of the child ports they expose, and `combine` rules over
`child(I, A)` atoms compute summaries.

The composite's own `facts` block is an implicit child named `self`. Its ports are the elements
it shares with the children, `at(I,P)` and the composite's port names. So that a shared element
exists in `self` as it does in the flattened structure, `self` also gets the element kinds
(unary facts such as `node/1`) that the children's facts give those elements. Stubs have no
facts and give no kinds: when the own facts mention a stub's port, declare its kind yourself,
for example `node(at(o2,out)).`

## The refinement check

In `mode both.` (the default), GadgetLab computes both relations and compares them. The
composite is **Verified** when they are equal, and **Refuted** when they differ, with the rows
that are only on one side. A difference usually means that the interface atoms miss an
interaction between a child and its surroundings. A summary that `observe` and `combine` compute
differently shows up the same way.

Try it: delete the line `edge(t,f). edge(f,base). edge(t,base).` from `clause3`. The flattened
structure still has the triangle, from the children. But `self` no longer knows `t`, so it has no
state for `at(o2,out)`. The abstract relation becomes empty, and the refinement check fails with
25 rows only in the concrete relation.

The results panel of a composite has an **Abstract** and a **Concrete** tab for the two
relations, each with its row count. When they differ, a **Refinement** section lists the rows
only in the abstract and only in the concrete relation. Each row has a ◉ button that paints a
witness on the **Flattened** view.

`mode abstract.` computes only the abstract relation; its status says "abstract, unrefined".
`mode concrete.` computes only the flattened one. Use them when one side is too expensive.

Properties of a composite in mode `both` are checked on both sides. On the abstract side only
queries over interface atoms can be answered; a query that mentions witness atoms or facts is
left to the concrete side.

## Stubs and top-down design

A **stub** has ports and exactly one `exact` contract, but no body. Its relation is the
contract's, restricted by the contract's `assuming`.

1. Declare stubs for the gadgets you need, each with the relation it should have.
2. Compose the stubs, and check the composite's properties. They are checked abstractly and come
   out **Verified, assuming stubs** with the list of stubs taken on trust.
3. Implement each stub with a concrete gadget, or with a further composite of stubs.
4. Write `implement <stub> by <gadget>.`, with `with <stub port> -> <gadget port>, …` if the
   port names differ. GadgetLab checks that the gadget's relation, renamed to the stub's ports,
   equals the stub's contract.
5. Once a stub is implemented and its `implement` check is Verified, it is no longer assumed.
   Flattening then uses the implementation, so the refinement checks become available.

```gdg check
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
gadget nots : col3 stub { ports { a. b. t. f. base. } }
contract nots_spec on nots exact {
  table {
    state(a,tt) state(b,ff) state(t,tt) state(f,ff) state(base,bb).
    state(a,ff) state(b,tt) state(t,tt) state(f,ff) state(base,bb).
  }
}
gadget twice : col3 composite {
  ports { a. b. t. f. base. }
  parts {
    place(nots, n1). place(nots, n2).
    glue((n1,b), (n2,a)).
    expose((n1,a), a). expose((n2,b), b).
    expose((N,K), K) :- N = (n1;n2), K = (t;f;base).
  }
}
property twice_copies on twice {
  forall A, B in {tt, ff}: sat(state(a,A), state(b,B)) <-> A = B.
}
% expect: nots=ok nots_spec=ok twice=ok twice_copies=verified-assuming-stubs
```

## On the canvas

A composite opens with its **Boxes** view above the text.

- Each child instance is a box, with its ports as pins. A stub's box says "(stub)", or names its
  implementation. A box placed by a rule shows a lock and cannot be changed on the canvas.
- **Place** an instance by dragging a gadget from the project tree onto the canvas, or with
  **Place** in the toolbar.
- **Glue** two ports by dragging from one pin to the other. **Expose** a pin by dragging it onto
  a port on the frame, or onto empty space for a new port. **Connect** in the toolbar does the
  same from the keyboard.
- Drag empty space to pan; zoom with the mouse wheel, with **+** and **−**, or with the + and -
  keys; **Fit** (F) shows everything. New
  instances are named after their gadget's first letter: `o1`, `o2` for `or2`.
- Select a box or a wire and press Delete, or **Delete** in the toolbar, to remove it. F2 renames an instance, in `parts`, in
  `at(I, P)` terms of `facts`, and in `layout`.
- A selected box shows the **parameters** of its gadget below the canvas. A new value is written
  as a `param(I, K, V)` fact; **reset** removes the fact, so the gadget's default applies. A
  value that a rule sets shows a lock.
- **Copy** and **Paste** (Ctrl+C, Ctrl+V) place a new instance of the same gadget with the same
  parameter values, also in another composite of the same problem. Ctrl+D does both. Glue and
  exposures are not copied.
- Click a port on the frame and press F2, or **Rename port**, to rename it in `ports`, in the
  `expose` facts and in the composite's own `facts`. Properties and contracts are other blocks:
  they keep the old name until you change them.
- Double-click a box, or select it and press Enter, to open the child. Double-clicking the
  `self` box, which stands for the composite's own `facts`, moves the editor to that block. A breadcrumb above the
  canvas shows the nesting path and leads back.
- **Flattened** shows the flattened structure, read-only, with each element ringed in the colour
  of its instance. A witness of a row of the concrete relation is painted there, and
  [**Explore**](canvas.md#explore) works there as on a concrete gadget.

Every canvas action is one edit of `parts`, `ports` or `layout`, so Undo works across the canvas
and the text, as it does for [concrete gadgets](canvas.md).
