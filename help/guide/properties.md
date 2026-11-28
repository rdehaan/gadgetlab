# Properties and contracts

A gadget's correctness is stated as **properties**, which are formulas over satisfiability
queries, and as **contracts**, which pin down its whole interface relation. Both are checked
exhaustively, so Verified is a proof for that finite gadget, relative to the encoding and the
solver.

## Properties

```gdg
property or2_iff on or2 {
  forall A, B in {tt, ff}:
    sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).
}
```

### Grammar

```ebnf
formula  = ( "forall" | "exists" ) Var { "," Var } "in" domain ":" formula
         | formula ( "<->" | "->" | "|" | "&" ) formula
         | "!" formula
         | "(" formula ")"
         | ( "sat" | "forced" | "qsat" ) "(" [ literals ] ")"
         | term ( "=" | "!=" | "<" | "<=" | ">" | ">=" ) term ;
domain   = "{" term { "," term } "}" | term ".." term | sortname ;
literals = literal { "," literal } ;   (* clingo body literals *)
term     = ground term pattern, with variables and integer + - *
         | "count" "(" [ literals ] ")" ;   (* the number of solutions satisfying the literals *)
```

- Precedence, from tightest: `!`, `&`, `|`, `->`, `<->`, then quantifiers. `->` groups to the
  right. A quantifier's body extends as far as possible.
- Variables are upper-case. Every variable must be bound by an enclosing quantifier before it is
  used, and may be bound only once. Inside a query, `_` and variables inside `{ … }` (aggregate
  elements) are clingo's own and need no binding.
- A domain is a set of terms, an integer interval, or a sort declared by the gadget's problem.
- A gadget parameter name in a term stands for its value, as with `-c`.
- Comparisons use clingo's total order on terms: integers < constants < strings < functions.
- The formula ends with a full stop.

### Queries

| Query | True when |
| --- | --- |
| `sat(L1, …, Ln)` | some solution of the gadget satisfies every literal |
| `forced(L1, …, Ln)` | every solution satisfies every literal; evaluated as `!sat(not L1) & … & !sat(not Ln)` |
| `qsat(L1, …, Ln)` | the gadget's facts are a yes-instance under the quantified reading, with the literals required in the `check`; see [Quantified problems](quantified.md). On a problem with an `encoding` it is `sat` |

`sat()` with no literals asks whether the gadget has any solution. Literals may mention interface
atoms (`state/2`, `summary/2`), witness atoms, instance facts, comparisons and aggregates.

`count(L1, …, Ln)` is a number, not a formula: the number of solutions of the gadget that satisfy
every literal. A solution is an answer set projected onto the witness signature (and the
interface atoms, which the observe rules derive from it). Compare it, or compute with it:

```gdg excerpt sat4_to_sat3.gdg
property split4_unique on split4 {
  forall A, B, C, D in {tt, ff}:
    count(state(in(1),A), state(in(2),B), state(in(3),C), state(in(4),D)) <= 1.
}
```

This is the gadget lemma of a parsimonious reduction: every state of the ports has at most one
extension inside the gadget. Each `count` is one solver call that enumerates the solutions, up to
the table row limit. It needs the gadget's facts, so it is not available on stubs or on the
abstract side of a composite. See [Kinds of reductions](reduction-kinds.md).

### Assumptions

An optional `assuming { … }` sub-block holds integrity constraints. They restrict the solutions
considered, for the relation table and for every query:

```gdg
property or2_tt on or2 {
  assuming { :- state(P,bb), port(P), P != base. }
  forall A, B in {tt, ff}: sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).
}
```

### Parameter sweeps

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

% a path a - m(1) - ... - m(n) - b, every vertex also adjacent to base
gadget chain : col3 {
  params { n = 1. }
  ports  { a. b. t. f. base. }
  facts {
    node(a;b;t;f;base). node(m(1..n)).
    edge(t,f). edge(f,base). edge(t,base).
    edge(a,base). edge(b,base). edge(m(I),base) :- I = 1..n.
    edge(a,m(1)). edge(m(n),b). edge(m(I),m(I+1)) :- I = 1..n-1.
  }
}

% a and b can agree exactly when the path has an even number of edges
property chain_parity on chain for n in 1..4 {
  forall A in {tt, ff}: sat(state(a,A), state(b,A)) <-> (n = 1 | n = 3).
}

% refuted at n = 2 and n = 4
property chain_copies on chain for n in 1..4 {
  forall A in {tt, ff}: sat(state(a,A), state(b,A)).
}
% expect: chain=ok chain_parity=verified chain_copies=refuted
```

The `for` clause names parameters declared in the gadget's `params` block, each with an integer
domain. The property is checked once per binding, and each binding has its own result, shown on
its own line. The property is Refuted if any binding is refuted, and Verified only if every
binding is. A parameter name inside the formula stands for its value. Without a `for` clause,
the parameter defaults are used.

### How a property is evaluated

1. The interface relation is computed once per parameter binding: one clingo call with all
   models projected onto `state/2` and `summary/2`, including the `assuming` constraints.
2. A query whose literals are all ground interface atoms, optionally negated with `not`, is
   answered from that table. Any other query costs one clingo call: the relation program plus
   `gl_q :- L1, …, Ln.` and `:- not gl_q.`
3. Quantifiers are expanded by the checker with short-circuiting, and queries are memoised by
   their ground text.
   A `qsat` query is one decision of the quantified solver, with its own limit on solver calls.
4. On failure, the report gives the falsifying binding of the outermost `forall` variables, every
   query evaluated under it with its truth value, and a witness for each true query.

<!-- generated:limits -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
| Limit | Default | When reached |
| --- | --- | --- |
| Time budget for automatic checks after an edit, active tab | 2 s | the check stops and stays Stale until it is run explicitly |
| Timeout for an explicitly started check | 60 s | Unknown |
| Timeout per solver call inside a test | 10 s | Unknown for that instance; the test option `timeout` overrides it |
| Rows in a cached relation table | 100,000 rows | a relation is Unknown; property queries fall back to solver calls |
| Solver calls per property | 5,000 calls | Unknown |
| Solver calls per quantified decision | 20,000 calls | Unknown for that instance or `qsat` query |
| Solver calls per synthesis | 50,000 calls | Unknown |
| Candidates guessed per synthesis | 5,000 candidates | Unknown |
| Facts from alias expansion in a backward map | 200,000 facts | only representative names are supplied, and the map must use `rep/2` |
<!-- /generated -->

A limit never yields Verified.

## Contracts

```gdg
contract or2_spec on or2 exact {
  assuming { :- state(P,bb), port(P), P != base. }
  spec {
    val(tt; ff).
    1 { state(a,V)   : val(V) } 1.
    1 { state(b,V)   : val(V) } 1.
    1 { state(out,V) : val(V) } 1.
    :- state(out,tt), state(a,ff), state(b,ff).
    :- state(out,ff), state(a,tt), state(b,tt).
    state(t,tt). state(f,ff). state(base,bb).
  }
}
```

A contract states the allowed interface states S, by one of two bodies:

- `spec { … }`: a clingo program over `state/2` and `summary/2`, with helper predicates. The sort
  facts of the problem and the `port/1` facts of the gadget are added. Its answer sets, projected
  onto the interface atoms, are the allowed states.
- `table { … }`: one interface state per statement, as ground interface atoms separated by
  whitespace. `empty.` is the state with no atoms; a table with no statements allows nothing.

```gdg
contract palette_table on palette exact {
  table { state(t,tt) state(f,ff) state(base,bb). }
}
```

The `assuming` constraints restrict both the gadget's relation R and S. The mode says how they
must compare:

| Mode | Holds when | Rows that refute it |
| --- | --- | --- |
| `exact` | R = S | both kinds below |
| `sound` | R ⊆ S | rows realisable but not allowed (in R only) |
| `complete` | R ⊇ S | rows allowed but not realisable (in S only) |

Contracts are checked at the gadget's default parameter values. On a composite, a contract is
checked against the relation that stands for it as a child; the exact contract of a stub defines
the stub instead (see [Composites and stubs](#composites-and-stubs)).

## Statuses

<!-- generated:statuses -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
| Status | JSON | Meaning |
| --- | --- | --- |
| Verified | `verified` | Holds for this finite object, by exhaustive search, relative to the encoding and the solver |
| Verified, assuming stubs | `verified-assuming-stubs` | As Verified, but the contracts of some stubs were taken on trust: they are unimplemented, or their `implement` check is not Verified |
| Refuted | `refuted` | A counterexample was found and is shown |
| Tested | `tested` | No counterexample among the instances tried; evidence, not proof |
| Stale | `stale` | An input changed since the last run: the fingerprint no longer matches |
| Unknown | `unknown` | A timeout or resource limit was reached |
| ok | `ok` | A relation was computed: a gadget’s, a stub’s, or a composite’s that is not refined (mode abstract or concrete, or unimplemented stubs); also the exact contract that defines a stub |
| error | `error` | Clingo or the evaluator reported an error |
| blocked | `blocked` | Not run, because of errors in the object or in what it depends on |
| not checked | `not-checked` | A test that was left out (`--no-tests`), or an object that has no check |
<!-- /generated -->

Every result carries a fingerprint: a SHA-256 hash of the assembled programs, constants, solve
options, formula or contract mode, limits and clingo version. An unchanged check is not re-run,
and a result whose fingerprint no longer matches is Stale. A check on a composite or a stub
cannot know its programs before it has ground the parts and the children, so its fingerprint
covers the text of every block it depends on instead.

## Composites and stubs

A property of a composite in mode `both` is checked on the abstract and on the concrete
relation, and shows a result per side. On the abstract side, and on a stub, only queries over
interface atoms can be answered; a query that mentions witness atoms or facts is an error there,
and in mode `both` it is left to the concrete side. A contract is checked against the relation
that stands for its gadget: a composite's abstract relation, or its concrete one in `mode
concrete.`. A result that used the contract of a stub that is not implemented, or whose
`implement` check is not Verified, is **Verified, assuming stubs**, with the list. See
[Composing gadgets and using stubs](compose.md).

## In the workbench

The results panel lists the properties and contracts of the active gadget, each with its status,
its time and a **Run** button. They run automatically while you edit, within a 2-second budget;
a check that needs longer stays Stale until you press Run or **Run all checks**. A failed check
expands to show its counterexample or its contract diff. **Show program** displays the clingo
programs a check ran, with the command line to re-run each with native clingo, and exports them
as `.lp` files.

### Why is it false?

A false `sat(…)` query in a counterexample, and a row that a contract allows but the gadget does
not realise, have a **why?** button (for concrete gadgets). It finds a minimal set of the
gadget's facts that already rules the query or the row out. Every fact in it is needed: leave
out any edge of it and the query becomes true. The facts are listed and selected on the canvas,
so you see the part of the gadget that is responsible. In the worked example, a broken OR gadget
with an extra edge `edge(a,out)` refutes `or2_iff`, and **why?** on the false query points at
`edge(a,out)` and its two nodes. When no fact is needed, the encoding and the observe rules rule
it out by themselves, for example because the observe rules never derive that state.

`gadgetlab explain <project.gdg> <gadget> --query "sat(…)"` (or `--row "<all the atoms of the
state>"`) does the same from the command line. Add `--assuming <contract or property>` to apply
its `assuming` block.

