# Exercise: a reduction from scratch

This exercise builds a complete reduction in an empty project, one block at a time, and uses
every part of the workbench on the way. It takes about an hour. At the end, the last section
gives a recipe for your own problems and reductions.

The reduction is from **NAE-3-SAT** (not-all-equal 3-SAT: every clause must have a true and a
false literal) to **3-colouring**. The idea fits in one sentence: a clause becomes a triangle
`k(1)`, `k(2)`, `k(3)`, and `k(I)` is joined to the node of the clause's `I`-th literal; a
triangle needs all three colours, so the three literal nodes cannot all have the same colour.

You will need the [tutorial](tutorial.md)'s vocabulary: interface relation, port state,
property, glue. The finished project is in the gallery as **Exercise: NAE-3-SAT to
3-colouring**; open it only to compare.

## 1. Start a blank project

On the start screen, choose **Blank project**. The editor holds one line, `gadgetlab 1`, and the
project tree is empty. Everything below is typed into the editor, or drawn on the canvas, which
writes the same text. Save the file now and then with **Save** (Ctrl+S); the browser also keeps
every edit.

## 2. Write the source problem

A problem is a signature and an encoding: an instance is a yes-instance iff the encoding has an
answer set together with it. Type:

```gdg excerpt nae3_to_col3.gdg
problem nae3 {
  sorts    { sign = {pos, neg}. }
  instance { var(elem). clause(elem). lit(elem, int, elem, sign). }
  witness  { true(elem). }
  encoding {
    { true(X) } :- var(X).
    on(C)  :- lit(C,_,X,pos), true(X).
    on(C)  :- lit(C,_,X,neg), var(X), not true(X).
    off(C) :- lit(C,_,X,pos), var(X), not true(X).
    off(C) :- lit(C,_,X,neg), true(X).
    :- clause(C), not on(C).
    :- clause(C), not off(C).
  }
}
```

- `var/1` and `clause/1` give the elements their kinds; `lit(C, I, X, S)` says that the `I`-th
  literal of clause `C` is variable `X` with sign `S`. Only `elem` arguments are element names;
  `int` and the sort `sign` are values.
- `true/1` is the witness: what a solution consists of.
- The encoding is ordinary clingo. Write the plainest correct one: it is the ground truth that
  every test compares against.

**Checkpoint.** `nae3` appears in the tree under Problems, and the Problems tab of the console
says "0 errors". A typo shows up as an underline with a message; codes such as L05 link to
[Lint codes](lint.md).

Now try the encoding on two instances before building on it:

```gdg excerpt nae3_to_col3.gdg
instance mixed : nae3 {
  facts {
    var(x;y;z).  clause(c1;c2).
    lit(c1,1,x,pos). lit(c1,2,y,pos). lit(c1,3,z,pos).
    lit(c2,1,x,neg). lit(c2,2,y,neg). lit(c2,3,z,pos).
  }
  expect yes.
}
```

```gdg excerpt nae3_to_col3.gdg
instance stuck : nae3 {
  facts { var(x). clause(c1). lit(c1,1,x,pos). lit(c1,2,x,pos). lit(c1,3,x,pos). }
  expect no.
}
```

Open `mixed` and press **Solve** above its canvas: a solution is painted. `stuck` says "This is
a no-instance: it has no solution." The `expect yes.` and `expect no.` lines state these known
answers, so they are checked on every edit, like properties: both instances show a Verified
badge in the tree, and if a later edit of the encoding breaks one, its badge turns red. See
[Writing a problem you can trust](trust.md). The canvas draws `lit` as links from clauses to variables,
because `lit` has two `elem` arguments; a [view](language.md#view) can change that, but it is
not needed here.

## 3. Write the target problem

The target is 3-colouring, exactly as in the worked example:

```gdg excerpt nae3_to_col3.gdg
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
  view {
    vertex node(X)   shape circle.
    link   edge(X,Y) undirected.
    paint  col(X,C)  fill C palette { r: red. g: green. b: blue. }.
  }
}
```

The `observe` rules are the important part. They say what a gadget shows to the outside: the
colour of a port, **relative to** the ports `t`, `f` and `base`. So a state is `tt`, `ff` or `bb`,
and the three colourings that differ by a permutation of colours give the same state. Every
gadget therefore carries the triangle `t`, `f`, `base`, and the reduction glues them all to one
shared copy.

## 4. The palette and the variable gadget

```gdg excerpt nae3_to_col3.gdg
gadget palette : col3 {
  ports { t. f. base. }
  facts { node(t;f;base). edge(t,f). edge(f,base). edge(t,base). }
}
```

```gdg excerpt nae3_to_col3.gdg
gadget varg : col3 {
  ports { pos. neg. t. f. base. }
  facts {
    node(pos;neg;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(pos,neg). edge(pos,base). edge(neg,base).
  }
}
```

```gdg excerpt nae3_to_col3.gdg
property varg_bool on varg {
  forall A in {tt, ff, bb}: sat(state(pos,A)) <-> A != bb.
}
```

Open `varg` and read its relation table: two rows. `pos` and `neg` are joined to each other and
to `base`, so one takes the colour of `t` and the other the colour of `f`: a variable. The
property `varg_bool` says that `pos` can be true or false but never base, and the properties
list marks it **Verified**.

## 5. Draw the clause gadget

Start the gadget empty, so that you can draw it:

```gdg
gadget nae : col3 { ports { } facts { } }
```

Open `nae`; the canvas appears above the text. While the gadget has no ports, the console lists
three infos from clingo, "atom does not occur in any rule head: port(P)", at the `observe` rules
of `col3`. They are harmless, and go once the gadget has ports.

1. Pick the **node** tool (or press 1) and click six times: `n1` to `n6`.
2. Select each in turn, press **F2**, and name them `k(1)`, `k(2)`, `k(3)`, `in(1)`, `in(2)`,
   `in(3)`. Element names are clingo terms, so `in(1)` is fine.
3. Pick the **edge** tool and drag `k(1)`–`k(2)`, `k(2)`–`k(3)`, `k(1)`–`k(3)`, and each `k(I)`
   to `in(I)`. (With the keyboard: select two elements and press L.)
4. Select the three `in` nodes and press **P**: they become ports.

Watch the text: every action is one small edit of `ports` and `facts`, and Undo takes it back.
The palette triangle is quicker to type than to draw: add `t`, `f` and `base` to `ports`, and
`node(t;f;base). edge(t,f). edge(f,base). edge(t,base).` to `facts`. The block now reads, up to
the order of its facts:

```gdg excerpt nae3_to_col3.gdg
gadget nae : col3 {
  ports { in(1). in(2). in(3). t. f. base. }
  facts {
    node(in(1..3); k(1..3); t; f; base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(k(1),k(2)). edge(k(2),k(3)). edge(k(1),k(3)).
    edge(k(1),in(1)). edge(k(2),in(2)). edge(k(3),in(3)).
  }
}
```

**Checkpoint.** The relation table has **24 rows**. Untick `t`, `f` and `base` to hide those
columns: the rows are every combination of `tt`, `ff` and `bb` on `in(1)` to `in(3)` except the
three in which all are equal, so 27 − 3 = 24. Tick **inputs/outputs** and mark `in(1)` and
`in(2)` as inputs: the table then lists, for each pair of input states, the states `in(3)` can
still take.

## 6. State what the gadget does

A property is a formula over satisfiability queries, checked exhaustively:

```gdg excerpt nae3_to_col3.gdg
property nae_iff on nae {
  forall A, B, C in {tt, ff}:
    sat(state(in(1),A), state(in(2),B), state(in(3),C)) <-> !(A = B & B = C).
}
```

It becomes **Verified** within a second: all 8 queries are answered from the relation table.

**Break it.** Delete `edge(k(1),k(3))` (on the canvas: select the edge, press Delete). The
relation grows to 27 rows, and `nae_iff` is **Refuted** at `A = tt, B = tt, C = tt`. Press
**◉ Paint** in the counterexample: the canvas shows a colouring in which all three literal
nodes are true, with `k(1)` to `k(3)` coloured as a path. Undo, and it is Verified again.

A contract pins down the whole relation, not just one consequence of it. **Freeze as contract**
under the relation table writes the current 24 rows as a `table` contract. A `spec` contract
says the same more readably, here under the assumption that no literal node is ever base (the
variable gadget guarantees that):

```gdg excerpt nae3_to_col3.gdg
contract nae_spec on nae exact {
  assuming { :- state(in(I),bb). }
  spec {
    val(tt; ff).
    1 { state(in(I),V) : val(V) } 1 :- I = 1..3.
    :- state(in(1),V), state(in(2),V), state(in(3),V).
    state(t,tt). state(f,ff). state(base,bb).
  }
}
```

It is **Verified**, with 6 rows on each side.

## 7. The reduction

A reduction is a deterministic clingo program over the source instance. It places gadgets and
glues their ports; GadgetLab expands it into a target instance. Add the block
`reduction nae3_to_col3 : nae3 -> col3 { }`, and inside it:

```gdg excerpt nae3_to_col3.gdg
  rules {
    place(palette, pal).
    place(varg, v(X)) :- var(X).
    place(nae, c(C))  :- clause(C).
    glue((v(X),S), (c(C),in(I))) :- lit(C,I,X,S).
    glue((G,K), (pal,K)) :- place(_,G), G != pal, K = (t;f;base).
  }
```

- `v(X)` and `c(C)` are instance names; they carry the source element they came from.
- `glue((v(X),S), (c(C),in(I)))` makes the `I`-th literal node of clause `C` the same node as
  the `pos` or `neg` node of `X`, by the literal's sign `S`.
- The last rule glues every gadget's triangle to the palette.

**Checkpoint.** Open `nae3_to_col3`. Its canvas is the reduction viewer: choose `mixed` under
**Source instance**. The formula appears on the left and its graph on the right, with each
gadget instance ringed in its own colour; the list beside them collapses an instance to one
node. Both sides are yes-instances, and a solution is painted on each.

## 8. Test it

A test runs the reduction on a family of source instances, decides both sides, and compares:

```gdg excerpt nae3_to_col3.gdg
test tiny on nae3_to_col3 {
  instances {
    var(x(1..2)).  clause(c(1..2)).
    lt(x(1),pos,1). lt(x(1),neg,2). lt(x(2),pos,3). lt(x(2),neg,4).
    1 { lit(C,I,X,S) : lt(X,S,_) } 1 :- clause(C), I = 1..3.
    :- lit(C,I,X,S), lit(C,I+1,Y,T), lt(X,S,A), lt(Y,T,B), A > B.
  }
  expect equivalent.
  mode both.
}
```

The `instances` block is a generator: each answer set is one source instance. The constraint
on `lt` orders the literals of a clause, so that formulas that differ only in that order are
generated once.

Open `tiny` and press **Run test**. Tests never run by themselves. In a few seconds it reads
**Tested (400 instances)**: 224 yes-instances and 176 no-instances, with the same answers on
the target, in mode `both`: the flattened graph with the full encoding, and the contract-level
program that joins the gadgets' relations. A test is evidence, not proof, and the status says
so.

## 9. Witness maps

A test can also check the correspondence of solutions. Add these two blocks inside the
reduction, after `rules`:

```gdg excerpt nae3_to_col3.gdg
  forward abstract {
    st(v(X), state(pos,tt)) :- true(X).
    st(v(X), state(pos,ff)) :- var(X), not true(X).
  }
```

```gdg excerpt nae3_to_col3.gdg
  backward abstract {
    true(X) :- st(v(X), state(pos,tt)).
  }
```

The forward map turns a truth assignment into the state of each variable's `pos` port; the
check is that the target has a solution with those states. The backward map reads an
assignment off a target solution; the check is that it solves the source. Run `tiny` again:
the summary now counts the witness-map checks, and all pass.

## 10. Break the reduction

Delete `edge(k(1),k(3))` from `nae` once more, and run `tiny`. It is **Refuted**, with 336 of
400 instances failing: 176 × _no-instance mapped to a yes-instance_, since a clause gadget with a
path instead of a triangle no longer forbids "all equal", and 160 × _backward map not a
solution_, since a colouring of the image no longer gives an NAE assignment. The failing
instances sort first. **View** opens one in the reduction viewer, with the input witness
painted on one side and the derived atoms on the other; **Save** writes its source instance
into the project as an `instance` block, a permanent regression case. Undo to repair.

## 11. Your own reduction: a recipe

The same order of work suits any reduction:

1. **Problems first, with instances.** Write the source and the target with the plainest
   correct encodings, and try each on a yes-instance and a no-instance (**Solve**, or
   `gadgetlab decide` on the command line). Declare one unary predicate per element kind
   (lint L13 reminds you).
2. **Choose the observables.** Decide what a gadget shows at its ports, and write `observe`
   rules for it. Make states relative to reference ports when the problem has a symmetry, as
   colours do. A witness with two `elem` arguments, such as an edge choice, needs hand-written
   rules (L12).
3. **Global constraints need a fragment.** A budget or connectivity only makes sense on a whole
   instance: write a `fragment` encoding for gadgets, report what they contribute as a
   `summary`, and add it up in the reduction's `accept` block. See the Vertex Cover example in
   [the gallery](examples.md).
4. **Gadgets with properties.** Draw or type each gadget, read its relation, and state the
   lemma of your proof as a property or a contract. A refuted property paints its
   counterexample.
5. **Compose.** Glue gadgets in a [composite](compose.md) when a part repeats, or straight in
   the reduction's `rules`. Extra target facts go through `out/1`.
6. **Test with both answers.** Make the generator small and exhaustive where you can, and check
   that the summary shows yes- and no-instances; a sample is not uniform. Order symmetric
   choices in the generator, as the `lt` constraint does above.
7. **Witness maps** turn the proof's two directions into checks; the abstract ones use port
   states only.
8. **When abstract and concrete disagree**, the interface atoms miss an interaction, as with
   Hamiltonian Cycle. Use `mode concrete.` for such targets.

For a target above NP, see [Quantified problems](quantified.md), and the QBF example in the
gallery for problems with any number of alternations.

Next: [Concepts](concepts.md), or [Writing a reduction and a test](reductions.md) for every
option of tests.
