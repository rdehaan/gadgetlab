<!-- Draft for the Help area (milestone 3) and the AI reference, parts 2, 6 and 7. -->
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
term     = ground term pattern, with variables and integer + - * ;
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
| `qsat(…)` | the quantified reading, for problems with quantified blocks (milestone 7) |

`sat()` with no literals asks whether the gadget has any solution. Literals may mention interface
atoms (`state/2`, `summary/2`), witness atoms, instance facts, comparisons and aggregates.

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

```gdg
property cover_cost on edge_gadget for w in 1..4 {
  forall K in 0..8: sat(summary(cost,K)) -> K >= w.
}
```

The `for` clause names parameters declared in the gadget's `params` block, each with an integer
domain. The property is checked once per binding, and each binding has its own result. The
property is Refuted if any binding is refuted, and Verified only if every binding is. Without a
`for` clause, the parameter defaults are used.

### How a property is evaluated

1. The interface relation is computed once per parameter binding: one clingo call with all
   models projected onto `state/2` and `summary/2`, including the `assuming` constraints.
2. A query whose literals are all ground interface atoms, optionally negated with `not`, is
   answered from that table. Any other query costs one clingo call: the relation program plus
   `gl_q :- L1, …, Ln.` and `:- not gl_q.`
3. Quantifiers are expanded by the checker with short-circuiting, and queries are memoised by
   their ground text.
4. On failure, the report gives the falsifying binding of the outermost `forall` variables, every
   query evaluated under it with its truth value, and a witness for each true query.

| Limit | Default | When reached |
| --- | --- | --- |
| Rows in the relation table | 100,000 | every query falls back to a solver call |
| Solver calls per property | 5,000 | Unknown |
| Timeout per check | 60 s | Unknown |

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

Contracts are checked at the gadget's default parameter values. Contracts on stubs and
composites are checked from milestone 5.

## Statuses

| Status | Meaning |
| --- | --- |
| Verified | Holds for this finite object, by exhaustive search, relative to the encoding and the solver |
| Refuted | A counterexample was found, and is shown |
| Unknown | A timeout or limit was reached |
| Stale | An input changed since the result was computed: its fingerprint no longer matches |

Every result carries a fingerprint: a SHA-256 hash of the assembled programs, constants, solve
options, formula or contract mode, limits and clingo version. An unchanged check is not re-run.
