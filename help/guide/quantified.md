# Quantified problems

Some problems ask more than "is there a solution?". A problem at the second level of the
polynomial hierarchy asks, for example, whether there is a choice such that every counter-choice
still leaves a solution. GadgetLab offers two ways to write such a problem:

- A **native disjunctive encoding** in an ordinary `encoding` block (a saturation encoding).
  Clingo decides it in one call, and everything in this guide works unchanged.
- **Quantified blocks**, described here. They are easier to read, and they reach beyond the
  second level.

## Writing the blocks

A problem may replace `encoding` by a sequence of `exists` and `forall` blocks, followed by a
`check` block:

```gdg
problem qdnf2 {                      % exists X forall Y: a 3-DNF formula holds
  sorts    { sign = {pos, neg}. }
  instance { evar(elem). avar(elem). term(elem). lit(elem, int, elem, sign). }
  witness  { true(elem). }
  exists   { { true(X) } :- evar(X). }
  forall   { { true(X) } :- avar(X). }
  check    {
    off(T) :- lit(T,_,X,pos), not true(X).
    off(T) :- lit(T,_,X,neg), true(X).
    holds  :- term(T), not off(T).
    :- not holds.
  }
}

% (x and y) or (not x and not y): x is chosen first, and y := not x falsifies both terms
instance order_matters : qdnf2 {
  facts {
    evar(x). avar(y).
    term(t1). lit(t1,1,x,pos). lit(t1,2,y,pos).
    term(t2). lit(t2,1,x,neg). lit(t2,2,y,neg).
  }
}
```

The blocks are read in the order written. With blocks Q1 B1, …, Qk Bk and check C, an instance
is a yes-instance when: Q1 answer set M1 of B1, Q2 answer set M2 of B2 together with M1, and so
on, such that C together with M1, …, Mk has an answer set. `exists` reads "for some answer
set", and `forall` reads "for every answer set".

- Each block sees the instance and the atoms of the blocks before it, as facts.
- A block passes on the atoms of the predicates that its own rules define. Do not define a
  predicate of an earlier block again in a later one.
- A `forall` block without any answer set makes the rest true. An `exists` block without any
  answer set makes it false.
- The check may contain choices of its own. They are existential and innermost: `qcnf2` in the
  gallery example chooses its existential variables in the check.

## How an instance is decided

The **quantified solver** works through the blocks by nested solving:

1. At an `exists` block it enumerates the answer sets, and stops at the first for which the
   rest holds.
2. At a `forall` block it looks for an answer set for which the rest fails, and stops at the
   first.
3. After the last block it solves the check once.
4. **Shortcut.** If the last block is a `forall` block and the check is deterministic, it
   solves the block and the check together, once: every constraint `:- B.` of the check
   becomes `gl_viol :- B.`, and `:- not gl_viol.` asks for a violated constraint. An answer set
   is a counterexample.
5. It remembers the result for every combination of passed-on atoms, so that equal situations
   are decided once.

The check counts as **deterministic** when it consists of facts, constraints and ordinary rules
without recursion through `not`, aggregates or conditional literals. A choice rule, a
disjunction, a weak constraint or a directive other than `#const` and `#defined` rules the
shortcut out; the solver then enumerates the last block as well. The test is cautious: it may
miss a deterministic check, and it never takes a check with choices for a deterministic one.

Nested solving takes one solver call per combination of answer sets in the worst case. A
decision may use at most 20,000 solver calls (a limit in **Settings**). Past the limit, and
when one call runs out of time, the answer is **Unknown**: a limit never gives an answer.

In the app, open an instance and choose **Solve**. The banner says whether it is a yes-instance
and how many solver calls that took. Where the first block decides the answer, its choice is
painted: a winning choice of a leading `exists` block on a yes-instance, or a choice of a
leading `forall` block that the rest cannot answer on a no-instance. Explore mode is not
available for these instances, because their solutions are not the answer sets of one program.

From the command line, `gadgetlab decide project.gdg` prints the same for every instance:

```text
instance order_matters : qdnf2: no-instance (quantified solver, 3 solver calls, shortcut)
```

## Gadgets: the flattened reading

Local lemmas about gadgets are usually about the check, not about who chooses first. So a
gadget over a quantified problem uses the **flattened reading**: every block counts as
existential, and the interface relation holds the jointly consistent interface states.
Relations, `sat`, `forced`, contracts, composition and refinement all use this reading, and
work as for any problem. If the problem has a `fragment` block, gadgets use that instead.

For the rare lemma about the alternation itself, `qsat(L1, …, Ln)` uses the quantified reading.
It is true when the gadget's facts are a yes-instance once the check is extended by the port
facts, the observe rules, the `assuming` constraints and the requirement that every literal
holds.

```gdg check
gadgetlab 1

problem colext2 {                    % every 2-colouring of the pre vertices extends
  sorts    { color = {r, g, b}. }
  instance { node(elem). edge(elem, elem). pre(elem). }
  witness  { col(elem, color). }
  forall   { 1 { col(N,r); col(N,g) } 1 :- pre(N). }
  check    {
    1 { col(N,C) : color(C) } 1 :- node(N), not pre(N).
    :- edge(X,Y), col(X,C), col(Y,C).
  }
  observe  {
    state(P,tt) :- port(P), col(P,C), col(t,C).
    state(P,ff) :- port(P), col(P,C), col(f,C).
    state(P,bb) :- port(P), col(P,C), col(base,C).
  }
}

% u0 is adjacent to f and base, so it has the colour of t.
% The universal player colours u0 and a.
gadget free : colext2 {
  ports { a. t. f. base. }
  facts {
    node(a;u0;t;f;base). pre(a;u0).
    edge(t,f). edge(f,base). edge(t,base). edge(u0,f). edge(u0,base).
  }
}

% flattened reading: a can take any of the three states
property flat on free { sat(state(a,tt)) & sat(state(a,ff)) & sat(state(a,bb)). }

% quantified reading: every colouring of u0 and a extends, but no state of a can be
% guaranteed against the universal player, except "not bb"
property quant on free {
  qsat() & !qsat(state(a,tt)) & !qsat(state(a,ff)) & qsat(not state(a,bb)).
}
% expect: free=ok flat=verified quant=verified
```

- A `qsat` query is one decision of the quantified solver, with the limit on solver calls of
  its own. It is never answered from the relation table.
- It needs the gadget's facts. It works on a concrete gadget and on the concrete side of a
  composite, and is an error on a stub or on a composite in mode `abstract`.
- On a problem with an `encoding`, `qsat` is the same as `sat`.
- Formula quantifiers over port states already say things like "for every state of these ports
  there is a state of that one" under the flattened reading. Try them first.

## Reductions and tests

A reduction from or to a quantified problem is written as any other. In a test, the source and
the target instance are decided by the quantified solver.

- A quantified target is decided in mode `concrete` only. This is the default for such a
  target; `mode both` or `mode abstract` is lint error [L11](lint.md#l11).
- Witness maps are not available when either problem is quantified (L11).
- An instance whose decision passes the limit on solver calls is undecided, like a timed-out
  one. The status message counts such instances, and a test in which no instance is decided is
  Unknown.
- Keep the generated instances small. With two universal variables and a check that has
  choices, a decision takes about five solver calls; every further universal variable doubles
  that.

The gallery example `qcnf2_to_colext2.gdg` reduces for-all-exists 3-CNF to 2-colouring
extension: given a graph and a set of marked vertices, does every 2-colouring of the marked
vertices extend to a proper 3-colouring? Its gadgets are those of the worked example, declared
over the target problem in an included library file. The extra vertex `u0` fixes which of the
two colours of the marked vertices means "true". Delete the three facts about `u0` from the
reduction and run the test again: it reports no-instances mapped to yes-instances.

## Symptoms

| Symptom | Likely cause |
| --- | --- |
| Unknown, "more than 20,000 solver calls (the limit for a quantified decision)" | The blocks have too many answer sets. Shrink the instance, or make the check deterministic so that the shortcut applies |
| A yes-instance you expected to be a no-instance | A later block defines a predicate of an earlier block again, so the earlier choice is not binding; or a choice sits in the check that belongs in a `forall` block |
| `qsat` and `sat` agree everywhere | The gadget's facts give the universal blocks nothing to choose (no `pre` vertex, no universal variable) |
| `qsat` cannot be answered on a composite | The composite is in mode `abstract`, or has unimplemented stubs |
