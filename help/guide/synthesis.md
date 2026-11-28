# Finding gadgets automatically

Designing a gadget by hand is trial and error on the canvas. When you know what the gadget must
do (a property, or a contract), GadgetLab can search for it: you describe the space of
gadgets to search, and the search reports the smallest one in it, or proves there is none.

```gdg excerpt col3_synthesis.gdg
synthesis or2_search : col3 {
  ports { a. b. out. t. f. base. }
  fixed { node(a;b;out;t;f;base). edge(t,f). edge(f,base). edge(t,base). }
  inner 0..2.
  use edge.
}

property or2_goal on or2_search {
  forall A, B in {tt, ff}:
    sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).
}
```

Run it, in its tab or with `pnpm cli synth`, and it finds the OR gadget of the worked example:
two inner nodes and five edges, the smallest within this schema.

## The synthesis block

A `synthesis` block reads like a gadget whose facts are left open. It names its problem and has:

- `ports { … }`: the gadget's ports, as in a gadget.
- `fixed { … }`: facts every candidate has, such as the palette triangle and the node facts of
  the ports. Optional.
- `inner A..B.` (or `inner N.`): how many inner elements a candidate may have. They are named
  `x(1)`, `x(2)`, … (another letter if a port starts with x). Default `0..2`.
- `use p, q.`: the predicates the search may add facts of. Their `elem` arguments range over
  the ports and the inner elements, sort arguments over the sort's values, and `int` arguments
  over `ints A..B.` (default `0..2`). A predicate the view draws as an undirected link is tried
  in one orientation only and without loops.
- `facts N.`: at most N facts are added to the fixed ones. Default 8.
- `minimise elements, facts.`: sizes are tried by the number of elements first, then by the
  number of added facts (the default); `minimise facts, elements.` reverses the order.

Each inner element gets a kind: the problem's one unary element predicate (`node` for `col3`),
or one of the unary element predicates listed in `use`. Every inner element must occur in an
added fact, so a gadget with fewer inner elements is never counted twice.

The **target** is every property and contract written `on` the synthesis block, as if it were a
gadget. A property may use `sat` and `forced` with quantifiers and comparisons; a contract may be
`exact`, `sound` or `complete`. `check` does not run a synthesis, and reports its block and its
targets as not checked; lint code [L19](lint.md#l19) catches what the search cannot use.

## What the result means

The search tries sizes in order and stops at the first size with a gadget that meets every
target. Each gadget it reports is checked again by the ordinary property and contract checks.

- **Found**: a gadget of that size meets the target, and no smaller one in the schema does. The
  result shows the gadget's facts and its relation; **Insert gadget** writes it into the project
  after the synthesis block, as `<name>_found`, where its relation and any properties you write
  on it are checked as usual.
- **None**: no gadget within the schema meets the target. Widen the schema (more inner
  elements, more facts, more predicates) or weaken the target.
- **Unknown**: the search ran out of solver calls or candidates (the limits "Solver calls per
  synthesis" and "Candidates guessed per synthesis" in Settings), was cancelled, or a call timed
  out.

"Smallest" is relative to the schema: a gadget that needs a predicate outside `use`, or more
inner elements than allowed, is not considered.

## How the search works

The search is a loop. A clingo program guesses a candidate fact set of the current size. The
candidate is checked with the ordinary relation and query programs. If it fails, the reason
becomes a constraint of the guess program, and the next candidate must avoid it:

- When the target needs a solution that the candidate lacks (a row of an exact contract, or a
  `sat` query that must be true), the guess program contains a copy of the problem's encoding
  that must find such a solution on the next candidate.
- When the candidate has a solution it should not have (a forbidden row, or a `sat` query that
  must be false), that solution is recorded, and the next candidate must break it: violate a
  constraint of the encoding with it, or leave one of its atoms unsupported.

Every learned constraint is necessary, so nothing that could meet the target is lost, and a size
whose guess program has no answer left has no gadget. The inner elements are interchangeable,
so the search orders them by the number of facts they occur in, which removes that symmetry.

The copies need the encoding in a guess-and-check form: witness atoms only from choice rules,
no disjunction, no directives but `#defined`. For other encodings the search still works, but it
learns only that a failed candidate failed, and so tries candidates one at a time; the result
says so.

## Tips

- Fix what you know. The palette triangle and the node facts of the ports belong in `fixed`, so
  the search spends no facts on them.
- Start small. A search over two inner nodes takes seconds; every further inner element
  multiplies the candidates.
- State the target as you would check it. The property of the gadget you want is the target;
  the result then satisfies it by the ordinary check.
- A result is a starting point: draw it, read its relation, and keep the property on it.

The gallery example `col3_synthesis.gdg` finds the variable and OR gadgets of 3-SAT to
3-colouring this way.

Next: [Writing a reduction and a test](reductions.md).
