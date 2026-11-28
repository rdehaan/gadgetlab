# How much a test shows

A passing test is evidence, not proof: "Tested (2000 instances)" means that no counterexample
was among those 2000. Two tools say how much that evidence is worth and make a failure easy to
read. **Coverage** shows what the family exercised. **Shrinking** turns a large counterexample
into a small one.

## Coverage

Every test on a reduction records two things while it runs:

- **Rules that fired.** For every rule of `rules` and of the witness-map blocks, the number of
  instances (or, for a map, witnesses) on which the rule derived something. A rule that never
  fired was never needed by the family, so the test says nothing about it.
- **Relation rows that were used.** At the abstract level, for every placed gadget, the rows of
  its relation that some solution of some image took. A row that no image used was not tested
  in context.

The test's message names the gaps, for example
`coverage: 18 of 28 gadget relation rows never used (clause3 7/25)`. The test panel has a
**Coverage** section with the details. **Details** lists every rule that never fired, with a
link to its line, and every unused row.

Read a gap as a question about your family, not as a failure:

- A rule for negative literals that never fired means that the family has no negative
  literals. Widen the generator.
- An unused row can be impossible in context. In the worked example, `clause3` is never given
  the base colour on an input, because its inputs are glued to literal ports, so its rows with
  `bb` on an input are never used. That is fine. A row you expect to matter, such as "all inputs
  false", needs an instance that reaches it.

In the gallery's review example, the triangle gadget's row with no corner taken is never used.
An independent set of size m takes one corner of every triangle, so that row never occurs in a
solution of an image.

Coverage costs one extra solver call per yes-instance at most. Once every row of every placed
relation has been used, that call is skipped. Rows are covered at the abstract level only (mode
`both` or `abstract`); rules at both.

## Shrinking

A failing row has a **Shrink** button, and the panel offers to shrink the smallest failure. The
search looks for a smaller instance that fails with the **same kind of failure**:

1. it removes elements, each with every fact it occurs in: halves first, then smaller groups,
   down to single elements;
2. it removes single facts, but never the kind fact (`var(x)`) of an element that stays;
3. it lowers integer arguments towards 0.

A step is kept only when the smaller instance still fails the same way. So the result fails for
the same reason as the original, as far as the failure's kind can tell.

**Staying in the family.** A 3-SAT generator never makes a clause with two literals, but a
smaller "instance" could have one, and a reduction may fail on it for a reason that no real
instance has. So by default every step must stay in the test's family. The generator must have
an answer set equal to the smaller instance up to a renaming of its elements, possibly with its
`#const` values lowered. Write the sizes of a generator as constants (`#const m = 3.`
`clause(c(1..m)).`) so that shrinking can make the family smaller. **allow any instance** drops
the condition, and the result then says that it may lie outside the family.

The result shows the smaller instance with **View**, which opens it in the reduction viewer with
the failure painted, and **Save as instance**, which writes it as an `instance` block. A saved
counterexample is checked from then on with the instances it is given to.

A test whose instances come from `instance` blocks has no generator, so its failures shrink with
any instance allowed. A failure of a `depends` statement involves two instances and does not
shrink.

## From the command line

```bash
gadgetlab check project.gdg --json            # test.coverage: rules and rows
gadgetlab shrink project.gdg small            # the smallest failure of test small, shrunk
gadgetlab shrink project.gdg small --instance 7 --any --json
```

`gadgetlab shrink` runs the test, takes its smallest failing instance (or `--instance n`), and
prints the shrunk instance as an `instance` block, ready to paste into the project.

Next: [Witness maps](witness-maps.md) make a test check the argument, not only the answers.
