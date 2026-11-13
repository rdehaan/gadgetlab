<!-- Draft for the Help area (milestone 3) and the AI reference, part 9. -->
# Command-line checker

```bash
gadgetlab check <project.gdg> [--only <name>] [--json]
gadgetlab export <project.gdg> <name> [--out <dir>]
gadgetlab --version
```

From the repository: `pnpm cli check examples/sat3_to_col3.gdg`.

The checker loads the project and its includes, and runs the lint pass. It then computes the
interface relation of every concrete gadget, and checks every property and contract on a concrete
gadget. Checks added by later milestones (composites, stubs, `implement`, reductions, tests) are
listed as "not checked".

| Option | Effect |
| --- | --- |
| `--only <name>` | Check one block and the blocks it depends on. Diagnostics from other blocks are left out. |
| `--json` | Print the report as JSON instead of text |

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | No error diagnostic, and every check that ran is ok or Verified |
| 1 | An error diagnostic, a Refuted or Unknown result (timeout or limit), a clingo error, or a check blocked by errors |
| 2 | Usage error, unknown block name, or the project file cannot be read |

## Text output

Diagnostics come first, as `file:line:col: severity[code]: message`. Clingo's messages are
mapped back to the position in the project file. Each relation follows as a table, with one
column per port and per summary, and one row per interface state:

```text
gadget or2: relation with 21 rows
  a   b   out  t   f   base
  bb  bb  bb   tt  ff  bb
  ...
```

A property shows its status and how its queries were answered. A refuted property shows the
falsifying binding of its outermost `forall` variables, every query evaluated under it, and a
witness for each true query:

```text
property or2_iff: Refuted (2 queries: 2 from the table, 0 solver calls)
  falsified at A = tt, B = ff:
    sat(state(a,tt), state(b,ff), state(out,tt)) is true
      witness: state(a,tt) state(b,ff) state(base,bb) state(f,ff) state(out,tt) state(t,tt)
```

With a `for` clause, there is one line per parameter binding. A contract shows its mode, the
sizes of both sides, and, when refuted, the rows that break the mode:

```text
contract or2_functional: Refuted (exact; 6 rows realisable, 4 rows allowed)
  realisable but not allowed: 2 rows
    a   b   out  t   f   base
    ff  tt  ff   tt  ff  bb
    tt  ff  ff   tt  ff  bb
```

## JSON output

```json
{
  "gadgetlab": "0.0.0",
  "format": 1,
  "clingo": "5.8.1",
  "clingoWasm": "0.6.0",
  "files": ["examples/sat3_to_col3.gdg"],
  "ok": true,
  "diagnostics": [
    { "severity": "error", "code": "L05", "message": "...", "file": "...", "line": 3, "col": 5,
      "endLine": 3, "endCol": 12, "block": "or2", "source": "lint" }
  ],
  "objects": [
    { "name": "or2", "kind": "gadget", "status": "ok", "timeMs": 3.1,
      "fingerprint": "sha256:...",
      "relation": {
        "ports": ["a", "b", "out", "t", "f", "base"],
        "columns": [{ "kind": "state", "key": "a" }],
        "rows": [["state(a,bb)", "state(b,bb)", "..."]],
        "table": [[["bb"], ["bb"], ["bb"], ["tt"], ["ff"], ["bb"]]]
      } },
    { "name": "or2_iff", "kind": "property", "status": "verified", "timeMs": 2.5,
      "fingerprint": "sha256:...",
      "bindings": [
        { "params": {}, "status": "verified", "timeMs": 2.4,
          "stats": { "queries": 4, "lookups": 4, "solverCalls": 0, "tableRows": 21 } }
      ] },
    { "name": "or2_spec", "kind": "contract", "status": "verified", "timeMs": 4.0,
      "fingerprint": "sha256:...",
      "contract": { "mode": "exact", "realised": 6, "allowed": 6,
                    "diff": { "notAllowed": [], "notRealisable": [] } } }
  ]
}
```

- `status` is one of `ok` (a relation was computed), `verified`, `refuted`, `unknown`, `error`,
  `blocked` (not run because of errors), or `not-checked` (added by a later milestone).
- `rows` lists each interface state as its atoms, sorted in clingo's term order.
- `table` holds the same states, with one cell per column.
- `bindings` has one entry per parameter binding of a property's `for` clause. A refuted binding
  has a `counterexample`: `{ "binding": [{ "variable": "A", "value": "tt" }], "queries":
  [{ "query": "sat(...)", "value": true, "via": "table", "witness": ["state(a,tt)", "..."] }] }`.
- `contract.diff.notAllowed` lists the rows realisable but not allowed; `notRealisable` the rows
  allowed but not realisable.
- `fingerprint` is the SHA-256 hash of everything the result depends on: the assembled programs,
  constants, options, formula, limits and clingo version. A stored result with another
  fingerprint is Stale.

## Exporting a check

`gadgetlab export` checks one gadget, property or contract and writes each clingo call it made as
a standalone `.lp` file in `--out` (default: the current directory). With one call the file is
`<name>.lp`; otherwise `<name>.1.lp`, `<name>.2.lp`, and so on, in the order of the calls. Each
file starts with a header:

```text
% GadgetLab check export: contract or2_spec, call 1 of 2: realised relation
% result:   Verified
% tool:     gadgetlab 0.0.0, format 1, clingo-wasm 0.6.0 / clingo 5.8.1
% check:    sha256:...
% command:  clingo or2_spec.1.lp -n 0 --project
% expected: SATISFIABLE, 6 models
% model:    state(a,ff) state(b,ff) state(base,bb) state(f,ff) state(out,ff) state(t,tt)
```

Run the command from the directory of the file. A relation call enumerates all models, projected
onto `state/2` and `summary/2`, and expects exactly the listed models. A query call expects only
SATISFIABLE or UNSATISFIABLE, because the first model found may differ between clingo versions.
