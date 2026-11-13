<!-- Draft for the Help area (milestone 3) and the AI reference, part 9. -->
# Command-line checker

```bash
gadgetlab check <project.gdg> [--only <name>] [--json]
gadgetlab --version
```

From the repository: `pnpm cli check examples/sat3_to_col3.gdg`.

The checker loads the project and its includes, runs the lint pass, and computes the interface
relation of every concrete gadget. Checks added by later milestones (properties, contracts,
composites, reductions, tests) are listed as "not checked".

| Option | Effect |
| --- | --- |
| `--only <name>` | Check one block and the blocks it depends on. Diagnostics from other blocks are left out. |
| `--json` | Print the report as JSON instead of text |

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | No error diagnostic, and every check that ran has a result |
| 1 | An error diagnostic, an Unknown result (timeout or row limit), or a gadget blocked by errors |
| 2 | Usage error, unknown `--only` name, or the project file cannot be read |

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
      "relation": {
        "ports": ["a", "b", "out", "t", "f", "base"],
        "columns": [{ "kind": "state", "key": "a" }],
        "rows": [["state(a,bb)", "state(b,bb)", "..."]],
        "table": [[["bb"], ["bb"], ["bb"], ["tt"], ["ff"], ["bb"]]]
      } }
  ]
}
```

- `status` is one of `ok`, `unknown`, `error`, `blocked` (not computed because of errors), or
  `not-checked` (added by a later milestone).
- `rows` lists each interface state as its atoms, sorted in clingo's term order.
- `table` holds the same states, with one cell per column.
