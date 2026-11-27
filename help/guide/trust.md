# Writing a problem you can trust

A reduction is only as good as the encodings of its two problems. A bug in an encoding looks
like a bug in the reduction. So check each problem on its own, before any reduction is written.
GadgetLab gives you three tools for that: known answers, a reference decider, and sanity checks.

```gdg check
gadgetlab 1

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
  reference {                          % brute force over assignments, in Lua
    #script (lua)
    function satisfiable()
      local vars = {}
      for _, v in ipairs(instance.var) do vars[#vars + 1] = v[1] end
      for mask = 0, (1 << #vars) - 1 do
        local val, ok, all = {}, {}, true
        for i, x in ipairs(vars) do val[x] = (mask >> (i - 1)) & 1 == 1 end
        for _, l in ipairs(instance.lit) do
          if (l[4] == "pos") == val[l[3]] then ok[l[1]] = true end
        end
        for _, c in ipairs(instance.clause) do if not ok[c[1]] then all = false end end
        if all then return 1 end
      end
      return 0
    end
    #end.
    :- @satisfiable() = 0.
  }
}

instance unsat_tiny : sat3 {
  facts { var(x). clause(c(1..2)). lit(c(1),1,x,pos). lit(c(2),1,x,neg). }
  expect no.
}

instance two_models : sat3 {
  facts { var(x;y). clause(c). lit(c,1,x,pos). lit(c,2,y,pos). }
  expect yes.
  expect count 3.
}

test encoding on sat3 {
  instances {                          % two unit clauses over two variables: 16 instances
    var(x(1..2)). clause(c(1..2)).
    1 { lit(C,1,X,S) : var(X), sign(S) } 1 :- clause(C).
  }
  limit 0.
}
% expect: unsat_tiny=verified two_models=verified encoding=tested
```

## Known answers

An `instance` block may state its answer:

- `expect yes.` and `expect no.`: the encoding must decide the instance this way.
- `expect count N.`: the encoding must have exactly N solutions, counted as answer sets projected
  onto the witness signature, the way `expect parsimonious` counts them. `expect count 0.` means
  the same as `expect no.`.

Known answers are checked on every edit, like properties, within the budget of automatic checks.
An instance that states its answer gets a status badge in the project tree. A mismatch is
Refuted, and the message says what the encoding gave: the answer, one solution (which you can
paint on the canvas), or the count.

Write a few known answers for every problem, by hand: the smallest yes-instance, the smallest
no-instance, and an instance whose number of solutions you can count. They catch most slips at
once. In the example above, flipping the sign in the second `ok/1` rule turns `unsat_tiny` into
a yes-instance, and its badge turns red.

For problems with quantified blocks, only `expect yes.` and `expect no.` are available, since
their solutions are not answer sets of one program (lint [L17](lint.md#l17)).

## A reference decider

A problem may carry a second decider in a `reference { … }` sub-block. Write it to be trusted by
reading, not to be fast: a brute force over all candidate solutions is ideal. It may be:

- **plain clingo**, written differently from the encoding. For 3-colouring, for example, a guess
  without a choice rule:

  ```gdg
  problem col3 {
    sorts    { color = {r, g, b}. }
    instance { node(elem). edge(elem, elem). }
    witness  { col(elem, color). }
    encoding {
      1 { col(N,C) : color(C) } 1 :- node(N).
      :- edge(X,Y), col(X,C), col(Y,C).
    }
    reference {
      col(N,C) :- node(N), color(C), not other(N,C).
      other(N,C) :- node(N), color(C), color(D), D != C, col(N,D).
      :- edge(X,Y), col(X,C), col(Y,C).
    }
  }
  ```

- **a Lua function** called from one rule, as in the first example. When the reference holds a
  `#script (lua)`, the tool defines a global Lua table `instance` before it: for every instance
  predicate, the list of its facts, each as a list of arguments. Integers are Lua numbers;
  constants and compound terms are their clingo text, as strings. So `lit(c(1),1,x,pos)` is
  `{"c(1)", 1, "x", "pos"}` in `instance.lit`. Lua functions must be deterministic and must not
  define `main` ([L03](lint.md#l03)).

The reference is used only by tests on the problem, so it costs nothing elsewhere.

## Tests on a problem

`test <name> on <problem> { … }` takes a family of instances exactly like a test on a reduction:
an `instances` generator or `instances from`, with `limit`, `sample … seed …` and `timeout`.
For every instance it runs the encoding and the reference, and fails where they disagree
("encoding and reference disagree"). `expect yes_to_yes.` and `expect no_to_no.` check one
direction only.

With `expect parsimonious.` it also compares the numbers of solutions, which needs a reference
that derives the witness predicates, such as the `col3` reference above (a Lua reference only
says yes or no).

The test panel shows the encoding's and the reference's answer per instance, and any instance
can be saved as an `instance` block, ready for an `expect` line. `mode`, `expect levin` and
`expect pls` belong to reductions and are lint errors here ([L17](lint.md#l17)).

## Sanity checks

A test on a problem also looks for signs of a wrong encoding that no comparison would show. They
are reported as warnings in its message and its summary, not as failures:

- **The encoding never said no, or never said yes**, on the family. Either the family is too
  easy, or the encoding misses a constraint (or has one too many). A family that never says no
  cannot find a wrong sign in a clause either: make it small enough to contain no-instances.
- **A witness predicate is never true** in any solution: a typo in a predicate name, or a rule
  that never fires.
- **The fragment adds a constraint.** For a problem with a `fragment`, an instance where the
  fragment has no solution but the encoding has one. A fragment may only drop the global
  constraints that make no sense on an open gadget; it must never add any.

## The problem wizard

**New problem** in the toolbar opens a dialog: pick a shape (graph, directed graph, CNF formula,
numbers, set system, schedule), name its predicates, and choose the witness (a subset, a
colouring, a truth assignment, an order). It adds a complete problem to the project: the
signature, the guess of the witness, `% TODO` lines where the constraints go, observe rules, a
view, a reference to fill in, two known-answer stubs and a test on the problem with a small
generator. The `expect no.` stub stays Refuted until the encoding has its constraints.

The command line has the same wizard:

```bash
pnpm cli new problem indset --shape graph --witness subset --pred edge=adj > indset.gdg
```

## A workflow

1. Write or generate the problem. Add two or three known answers by hand.
2. Write a reference that is obviously right, even if slow.
3. Write a test on the problem whose family has both yes- and no-instances, and run it.
4. Read the warnings. Then go on to gadgets and reductions.

Next: [Properties and contracts](properties.md).
