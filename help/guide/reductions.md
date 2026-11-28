# Writing a reduction and a test

A **reduction** is a clingo program that turns an instance of one problem into gadget
placements, and so into an instance of another problem. A **test** runs it on a bounded family of
source instances and checks that each one is a yes-instance exactly when its image is.

```gdg
reduction sat3_to_col3 : sat3 -> col3 {
  rules {
    place(palette, pal).
    place(varg, v(X))    :- var(X).
    place(clause3, c(C)) :- clause(C).
    glue((v(X),S), (c(C),in(I))) :- lit(C,I,X,S).
    glue((G,K), (pal,K)) :- place(_,G), G != pal, K = (t;f;base).
  }
}

test small on sat3_to_col3 {
  instances {
    #const n = 3.  #const m = 3.
    var(x(1..n)).  clause(c(1..m)).
    1 { lit(C,I,X,S) : var(X), sign(S) } 1 :- clause(C), I = 1..3.
  }
  sample 2000 seed 1.
}
```

A passing test is **evidence, not proof**. Its status reads "Tested (n instances)", never
Verified; n counts the instances decided on both sides, so timeouts are not in it. Its
coverage says which rules and gadget rows the instances exercised, and a failing instance can be
shrunk to a small one: see [How much a test shows](evidence.md).

## The rules block

`rules` sees the source instance as facts, and the sort facts of both problems. It must have
exactly one answer set, so it has no choice rules. GadgetLab reads four predicates from it:

| Atom | Meaning |
| --- | --- |
| `place(G, I)` | An instance named `I` of gadget `G` in the target instance |
| `glue((I1,P1), (I2,P2))` | Port `P1` of `I1` and port `P2` of `I2` are the same element |
| `param(I, K, V)` | Instance `I` gets the value `V` for its parameter `K` |
| `out(F)` | Add the fact `F` to the target instance |

Target facts are written only through `out`, so the two problems may share predicate names.
Inside `F`, `at(I, P)` names port `P` of instance `I`, and any other constant is a new element.
Numbers are ordinary clingo: `param(j(X), d, 2*W) :- weight(X,W).` or
`out(budget(N+1)) :- N = #count { X : var(X) }.`

A reduction may also hold `depends` statements, such as `depends var, clause on dim.`: the
image over the first predicates depends only on the source over the others. They serve
compilability and prediction-preserving reductions; see [Kinds of reductions](reduction-kinds.md).

Name instances after the source elements they come from, as `v(X)` and `c(C)` above. The name
is what the viewer shows, and what witness maps refer to.

**Expansion** grounds the rules on one source instance and then flattens exactly as for a
composite: elements are renamed to `at(I, e)`, glued ports become one element, and duplicate
facts vanish. See [Composing gadgets and using stubs](compose.md).

## The test block

A test names its instances in one of two ways:

- `instances { … }` is a clingo program. Each answer set, projected to the source signature, is
  one source instance. It sees the sort facts of the source problem.
- `instances from a, b.` names `instance` blocks of the source problem.
- `instances from g with n = 5.` takes the family of a generator block, or of a library
  generator such as `std:gen_3cnf`; see [Families of instances](families.md).

| Option | Default | Meaning |
| --- | --- | --- |
| `limit N.` | 1000 | Take the first `N` answer sets, in solver order |
| `sample N seed S.` | off | Take `N` answer sets with randomised solver heuristics. This is not a uniform sample. It replaces `limit` |
| `timeout T.` | 10 | Seconds per solver call |
| `expect E.` | `equivalent` | `equivalent`, `yes_to_yes` or `no_to_no`: the direction to check. Further values, also several separated by commas: `parsimonious`, `levin`, `pls`; see [Kinds of reductions](reduction-kinds.md) |
| `mode M.` | `both` | `concrete`, `abstract` or `both`: how the target is decided |
| `witnesses N.` | 20 | Witnesses tried per yes-instance and per witness-map block; `witnesses all.` tries every one |
| `up to renaming.` | off | Keep one instance per class of instances that differ only in the names of elements |
| `balance.` | off | Keep as many yes- as no-instances of the source; see [Families of instances](families.md) |

Breaking symmetries in the generator is ordinary ASP, and worth it: fewer instances that differ
only by renaming means more coverage per second. `up to renaming.` does it for you, exactly.

## What a test does with each instance

1. It decides the source instance with the source problem's `encoding`.
2. It expands the reduction.
3. It decides the target instance.
4. It compares the answers, and records the target's size and the time. If both are
   yes-instances, it checks the [witness maps](witness-maps.md).

In **concrete** mode, step 3 solves the flattened target with the target problem's full
`encoding`. This is the ground truth.

In **abstract** mode, step 3 solves the contract-level program: each placed gadget is replaced
by its relation, glued ports must agree on their states, and the reduction's `accept` block is
added. Abstract mode works with stubs, so a design can be tested before any gadget is drawn.

In mode **both**, a disagreement between the two is its own kind of failure. It means the
contract-level argument is wrong, even if the reduction happens to be right.

If a problem has quantified blocks, its instances are decided by the quantified solver in
steps 1 and 3. A quantified target is decided in mode `concrete` only, which is then the
default, and witness maps are not available. See [Quantified problems](quantified.md).

## Global constraints: `accept`

A budget or a capacity is checked on the whole instance, not inside one gadget. Give the target
problem a `fragment` encoding without the global constraint and a `summary` for the quantity.
Then state the constraint over the children in `accept`:

```gdg check
gadgetlab 1

problem pick {                      % at most cap items, and every must item
  instance { item(elem). must(elem). cap(int). }
  witness  { in(elem). }
  encoding {
    { in(X) } :- item(X).
    :- must(X), not in(X).
    :- cap(K), #count { X : in(X) } > K.
  }
}

problem cover {
  instance { node(elem). want(elem). budget(int). }
  witness  { on(elem). }
  encoding {
    { on(N) } :- node(N).
    :- want(N), not on(N).
    :- budget(K), #count { N : on(N) } > K.
  }
  fragment {                        % the same, without the budget
    { on(N) } :- node(N).
    :- want(N), not on(N).
  }
  observe {
    state(P,on)  :- port(P), on(P).
    state(P,off) :- port(P), not on(P).
    summary(cost,C) :- C = #count { N : on(N) }.
  }
}

gadget cell   : cover { ports { p. } facts { node(p). } }
gadget forced : cover { ports { p. } facts { node(p). want(p). } }

reduction pick_to_cover : pick -> cover {
  rules {
    place(cell, c(X))   :- item(X), not must(X).
    place(forced, m(X)) :- must(X).
    out(budget(K)) :- cap(K).
  }
  accept {
    :- out(budget(K)), #sum { C,I : child(I, summary(cost,C)) } > K.
  }
}

test all on pick_to_cover {
  instances {
    item(a;b;c).
    { must(X) } :- item(X).
    1 { cap(0..3) } 1.
  }
}
% expect: cell=ok forced=ok pick_to_cover=ok all=tested
```

`accept` sees the source instance, `place/2`, `out/1` and `child(I, A)`: interface atom `A` of
placed instance `I`. The `out` facts form an implicit child named `self`, as the own facts of a
composite do.

## Reading the results

The results panel of a test shows:

- **Run test** and, while it runs, the progress and a Cancel button. Tests never run
  automatically after an edit; they wait for you. **Run all checks** in the toolbar runs them
  too.
- **The summary**: instances, yes and no counts on each side, failures and timeouts, and the
  witness-map checks per block.
- **The size plot**: target size against source size, to make growth visible.
- **The table of instances**, failures first. **View** opens a row in the reduction viewer.
  **Save** writes the source instance into the project as an `instance` block, so a
  counterexample becomes a permanent regression case.
- **Filters** above the table: by result, by the source's answer, and by text. The text filter
  keeps the rows in which every word occurs in a fact of the source instance, in its name or in
  a failure. A click on the header of **#**, **Result**, **Source**, **Size** (by facts) or
  **ms** sorts by that column, and a second click reverses the order. **only the N that did not
  pass** hides the passing rows, and long tables show 100 rows at a time with **Show more**. **Clear** brings back all rows, failures first.

Read the message under the status. It says when a direction was never exercised, for example
"no no-instance among them": a family with only yes-instances cannot show that no-instances map
to no-instances.

| Failure | Meaning |
| --- | --- |
| yes-instance mapped to a no-instance | The image of a solvable source has no solution |
| no-instance mapped to a yes-instance | The image of an unsolvable source has a solution |
| abstract and concrete answers differ | The contract-level argument is wrong for this instance |
| forward map not extendable | See [witness maps](witness-maps.md) |
| backward map not a solution | See [witness maps](witness-maps.md) |
| forward map not a solution | `expect levin`: see [Kinds of reductions](reduction-kinds.md#levin-reductions) |
| numbers of solutions differ | `expect parsimonious`: see [Kinds of reductions](reduction-kinds.md#parsimonious-reductions) |
| source instance without a solution | `expect pls`: see [Kinds of reductions](reduction-kinds.md#pls-reductions-and-other-total-search-problems) |
| image depends on more than declared | A `depends` statement: see [Kinds of reductions](reduction-kinds.md#compilability-reductions) |

An instance that runs out of time is counted as a timeout, not as a pass. A test in which no
instance is decided is Unknown.

## The reduction viewer

The canvas of a test or a reduction is the reduction viewer: the source instance on the left
and its image on the right, both read-only.

- For a test, open a row of the results table with **View**.
- For a reduction, choose one of the project's `instance` blocks in **Source instance** above
  the canvas.
- **Gadget instances** are listed beside the target. Each element wears a ring in its instance's
  colour. The triangle before a name collapses that instance to one node; the name selects its
  elements. **Collapse all** and **Expand all** do it for every instance.
- When both sides are yes-instances, one solution is painted on each; the **witnesses** box turns
  the painting off and on. For a witness-map
  failure, the input witness is painted on one side and the derived atoms on the other.
- [**Explore**](canvas.md#explore) on either side treats that side as an instance of its
  problem: pin a value and see what the other elements can still be. It is on for one side at a
  time, and it replaces the painted witnesses of that side while it is on.
- **Save source** and **Save target** write either side as an `instance` block, which you can
  then draw, solve and edit like any other.

## From the command line

```bash
gadgetlab check project.gdg --only small     # run one test
gadgetlab check project.gdg --no-tests       # everything but the tests
gadgetlab export project.gdg small           # the generator call, and the calls of one instance
gadgetlab decide project.gdg                 # is each instance block a yes-instance?
```

Next: [Writing witness maps](witness-maps.md).
