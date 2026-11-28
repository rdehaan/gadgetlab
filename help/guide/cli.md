# Command line

```bash
gadgetlab check <project.gdg> [--only <name>] [--json] [--no-tests] [--no-cache]
gadgetlab export <project.gdg> <name> [--out <dir>]
gadgetlab decide <project.gdg> [<instance> ...] [--json] [--calls <n>]
gadgetlab new problem <name> --shape <shape> --witness <witness> [--pred <role>=<name> ...] [--blocks]
gadgetlab synth <project.gdg> [<synthesis> ...] [--json]
gadgetlab tex <project.gdg> [<name> ...] [--out <dir>] [--no-tests] [--no-cache]
gadgetlab shrink <project.gdg> <test> [--instance <n>] [--any] [--json]
gadgetlab explain <project.gdg> <gadget> (--row "<atoms>" | --query "sat(…)") [--assuming <block>] [--json]
gadgetlab notes <project.gdg> [--json] [--prompt] [--stamp] [--round <text>] [--author ai|human] [--check] [--no-tests] [--no-cache]
gadgetlab take <project.gdg> [--from <file|dir>] [--force] [--json]
gadgetlab init [<dir>] [--force]
gadgetlab --version
```

From the repository: `pnpm cli check examples/sat3_to_col3.gdg`.

The checker loads the project and its includes, and runs the lint pass. It then computes the
interface relation of every gadget, checks every property and contract, and checks every
`implement` statement. A composite in mode `both` prints both relations and, if they differ, the
rows only on one side. It then runs every test, spreading its instances over several solver
instances. A test prints its summary and its first failing instances, each with its facts and,
for witness maps, the witness and the derived atoms. A reduction is reported as ok, with the
names of its tests.

| Option          | Effect                                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| `--only <name>` | Check one block and the blocks it depends on. Diagnostics from other blocks are left out.                             |
| `--json`        | Print the report as JSON instead of text                                                                              |
| `--no-tests`    | Leave the tests out; they are reported as "not checked". Useful while working on gadgets, as a test can take a minute |
| `--no-cache`    | Check everything again, instead of reusing the results of unchanged checks from the disk cache                        |

## The result cache

The checker keeps every definite result on disk, by the fingerprint of the check: its programs,
options, limits and the clingo version. Checking an unchanged block again takes no solver call,
so the second `gadgetlab check` of the worked example's `tiny` test takes 0.2 s instead of 22.
The text output then ends with a line saying how many results came from the cache. The cache
is in `$GADGETLAB_CACHE_DIR`, else `$XDG_CACHE_HOME/gadgetlab`, else `~/.cache/gadgetlab`, with a
directory per version of the checker's code, so results of older code are never reused.
`--no-cache` (or `GADGETLAB_NO_CACHE=1`) checks everything again. The app keeps the same kind of
cache in the browser, and since M24 it keeps synthesis results there too.

## Exit codes

| Code | Meaning                                                                                                           |
| ---- | ----------------------------------------------------------------------------------------------------------------- |
| 0    | No error diagnostic, and every check that ran is ok or Verified                                                   |
| 1    | An error diagnostic, a Refuted or Unknown result (timeout or limit), a clingo error, or a check blocked by errors |
| 2    | Usage error, unknown block name, or the project file cannot be read                                               |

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

A test shows its status with the number of instances, its summary, and up to five failing
instances in full:

```text
test small: Refuted (40 failing instances of 40: 40 × forward map not extendable)
  instances: 40; source 40 yes, 0 no; target 40 yes, 0 no (concrete and abstract); 40 failing, 0 timed out
  witness maps: forward concrete 205/205, backward concrete 800/800, forward abstract 59/99, backward abstract 205/205
  largest target: 27 elements, 75 facts
  instance 1: clause(c(1)). clause(c(2)). clause(c(3)). var(x(1)). ...
    forward map not extendable (abstract)
      witness: true(x(1)) true(x(2))
      derived: st(v(x(1)),state(pos,ff)) st(v(x(2)),state(pos,ff)) st(v(x(3)),state(pos,tt))
```

On a terminal, a running test prints its progress on standard error.

## JSON output

An abridged example:

```json
{
  "gadgetlab": "0.1.0",
  "format": 1,
  "clingo": "5.8.1",
  "clingoWasm": "0.6.0",
  "files": ["examples/sat3_to_col3.gdg"],
  "ok": true,
  "diagnostics": [
    {
      "severity": "error",
      "code": "L05",
      "message": "...",
      "file": "...",
      "line": 3,
      "col": 5,
      "endLine": 3,
      "endCol": 12,
      "block": "or2",
      "source": "lint"
    }
  ],
  "objects": [
    {
      "name": "or2",
      "kind": "gadget",
      "status": "ok",
      "timeMs": 3.1,
      "fingerprint": "sha256:...",
      "relation": {
        "ports": ["a", "b", "out", "t", "f", "base"],
        "columns": [{ "kind": "state", "key": "a" }],
        "rows": [["state(a,bb)", "state(b,bb)", "..."]],
        "table": [[["bb"], ["bb"], ["bb"], ["tt"], ["ff"], ["bb"]]]
      }
    },
    {
      "name": "or2_iff",
      "kind": "property",
      "status": "verified",
      "timeMs": 2.5,
      "fingerprint": "sha256:...",
      "bindings": [
        {
          "params": {},
          "status": "verified",
          "timeMs": 2.4,
          "stats": { "queries": 4, "lookups": 4, "solverCalls": 0, "tableRows": 21 }
        }
      ]
    },
    {
      "name": "or2_spec",
      "kind": "contract",
      "status": "verified",
      "timeMs": 4.0,
      "fingerprint": "sha256:...",
      "contract": {
        "mode": "exact",
        "realised": 6,
        "allowed": 6,
        "diff": { "notAllowed": [], "notRealisable": [] }
      }
    }
  ]
}
```

- `status` is one of the statuses in the table below.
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

### Statuses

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

### Schema

The full schema of the output, as JSON Schema:

<!-- generated:cli-json-schema -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "gadgetlab check --json",
  "type": "object",
  "properties": {
    "gadgetlab": {
      "type": "string",
      "description": "Version of the tool"
    },
    "format": {
      "type": "number",
      "description": "Project format version"
    },
    "clingo": {
      "type": "string",
      "description": "Version of the bundled clingo"
    },
    "clingoWasm": {
      "type": "string",
      "description": "Version of clingo-wasm"
    },
    "files": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "The root file first, then included files in load order"
    },
    "ok": {
      "type": "boolean",
      "description": "False on any error diagnostic or failing check"
    },
    "diagnostics": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "severity": {
            "type": "string",
            "enum": [
              "error",
              "warning",
              "info"
            ]
          },
          "code": {
            "type": "string",
            "description": "Lint code, such as L05"
          },
          "message": {
            "type": "string"
          },
          "file": {
            "type": "string"
          },
          "line": {
            "type": "number",
            "description": "1-based"
          },
          "col": {
            "type": "number",
            "description": "1-based, in UTF-16 code units"
          },
          "endLine": {
            "type": "number"
          },
          "endCol": {
            "type": "number"
          },
          "block": {
            "type": "string",
            "description": "The block it belongs to"
          },
          "source": {
            "type": "string",
            "enum": [
              "parser",
              "lint",
              "clingo"
            ]
          }
        },
        "required": [
          "severity",
          "message",
          "source"
        ]
      }
    },
    "objects": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "name": {
            "type": "string"
          },
          "kind": {
            "type": "string",
            "enum": [
              "gadget",
              "composite",
              "stub",
              "contract",
              "property",
              "implement",
              "reduction",
              "test",
              "instance"
            ]
          },
          "status": {
            "type": "string",
            "enum": [
              "verified",
              "verified-assuming-stubs",
              "refuted",
              "tested",
              "stale",
              "unknown",
              "ok",
              "error",
              "blocked",
              "not-checked"
            ]
          },
          "message": {
            "type": "string"
          },
          "timeMs": {
            "type": "number"
          },
          "fingerprint": {
            "type": "string",
            "description": "sha256:<hex> of everything the result depends on"
          },
          "relation": {
            "type": "object",
            "properties": {
              "ports": {
                "type": "array",
                "items": {
                  "type": "string"
                }
              },
              "columns": {
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "kind": {
                      "type": "string",
                      "enum": [
                        "state",
                        "summary"
                      ]
                    },
                    "key": {
                      "type": "string"
                    }
                  },
                  "required": [
                    "kind",
                    "key"
                  ]
                }
              },
              "rows": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "string"
                  }
                },
                "description": "Each interface state as its atoms, in term order"
              },
              "table": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "array",
                    "items": {
                      "type": "string"
                    }
                  }
                },
                "description": "The same states, one cell (list of values) per column"
              }
            },
            "required": [
              "ports",
              "columns",
              "rows",
              "table"
            ],
            "description": "Gadgets: the relation. Composites: the one that stands for them as a child (abstract, or concrete in mode concrete). Stubs: their exact contract"
          },
          "sides": {
            "type": "object",
            "properties": {
              "abstract": {
                "type": "object",
                "properties": {
                  "ports": {
                    "type": "array",
                    "items": {
                      "type": "string"
                    }
                  },
                  "columns": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "kind": {
                          "type": "string",
                          "enum": [
                            "state",
                            "summary"
                          ]
                        },
                        "key": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "kind",
                        "key"
                      ]
                    }
                  },
                  "rows": {
                    "type": "array",
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "string"
                      }
                    },
                    "description": "Each interface state as its atoms, in term order"
                  },
                  "table": {
                    "type": "array",
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "array",
                        "items": {
                          "type": "string"
                        }
                      }
                    },
                    "description": "The same states, one cell (list of values) per column"
                  }
                },
                "required": [
                  "ports",
                  "columns",
                  "rows",
                  "table"
                ]
              },
              "concrete": {
                "type": "object",
                "properties": {
                  "ports": {
                    "type": "array",
                    "items": {
                      "type": "string"
                    }
                  },
                  "columns": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "kind": {
                          "type": "string",
                          "enum": [
                            "state",
                            "summary"
                          ]
                        },
                        "key": {
                          "type": "string"
                        }
                      },
                      "required": [
                        "kind",
                        "key"
                      ]
                    }
                  },
                  "rows": {
                    "type": "array",
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "string"
                      }
                    },
                    "description": "Each interface state as its atoms, in term order"
                  },
                  "table": {
                    "type": "array",
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "array",
                        "items": {
                          "type": "string"
                        }
                      }
                    },
                    "description": "The same states, one cell (list of values) per column"
                  }
                },
                "required": [
                  "ports",
                  "columns",
                  "rows",
                  "table"
                ]
              }
            },
            "required": [],
            "description": "Composites: the relation of each side that was computed"
          },
          "refinement": {
            "type": "object",
            "properties": {
              "onlyAbstract": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "string"
                  }
                }
              },
              "onlyConcrete": {
                "type": "array",
                "items": {
                  "type": "array",
                  "items": {
                    "type": "string"
                  }
                }
              }
            },
            "required": [
              "onlyAbstract",
              "onlyConcrete"
            ],
            "description": "Composites in mode both: the rows that differ between the sides"
          },
          "bindings": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "params": {
                  "type": "object",
                  "additionalProperties": {
                    "type": "number"
                  }
                },
                "side": {
                  "type": "string",
                  "enum": [
                    "abstract",
                    "concrete",
                    "contract"
                  ],
                  "description": "Composites and stubs: the side this result is about"
                },
                "status": {
                  "type": "string",
                  "enum": [
                    "verified",
                    "verified-assuming-stubs",
                    "refuted",
                    "tested",
                    "stale",
                    "unknown",
                    "ok",
                    "error",
                    "blocked",
                    "not-checked"
                  ]
                },
                "message": {
                  "type": "string"
                },
                "counterexample": {
                  "type": "object",
                  "properties": {
                    "binding": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "variable": {
                            "type": "string"
                          },
                          "value": {
                            "type": "string"
                          }
                        },
                        "required": [
                          "variable",
                          "value"
                        ]
                      }
                    },
                    "queries": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "query": {
                            "type": "string",
                            "description": "The ground query"
                          },
                          "value": {
                            "type": "boolean"
                          },
                          "via": {
                            "type": "string",
                            "enum": [
                              "table",
                              "solver"
                            ]
                          },
                          "witness": {
                            "type": "array",
                            "items": {
                              "type": "string"
                            }
                          }
                        },
                        "required": [
                          "query",
                          "value",
                          "via"
                        ]
                      }
                    }
                  },
                  "required": [
                    "binding",
                    "queries"
                  ],
                  "description": "The falsifying binding of the outermost forall variables, and every query under it"
                },
                "stats": {
                  "type": "object",
                  "properties": {
                    "queries": {
                      "type": "number"
                    },
                    "lookups": {
                      "type": "number"
                    },
                    "solverCalls": {
                      "type": "number"
                    },
                    "tableRows": {
                      "type": "number"
                    }
                  },
                  "required": [
                    "queries",
                    "lookups",
                    "solverCalls"
                  ]
                },
                "timeMs": {
                  "type": "number"
                }
              },
              "required": [
                "params",
                "status",
                "stats",
                "timeMs"
              ]
            },
            "description": "Properties: one entry per parameter binding (and per side, for composites in mode both)"
          },
          "contract": {
            "type": "object",
            "properties": {
              "mode": {
                "type": "string",
                "enum": [
                  "exact",
                  "sound",
                  "complete"
                ]
              },
              "realised": {
                "type": "number",
                "description": "Rows of R"
              },
              "allowed": {
                "type": "number",
                "description": "Rows of S"
              },
              "diff": {
                "type": "object",
                "properties": {
                  "notAllowed": {
                    "type": "array",
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "string"
                      }
                    }
                  },
                  "notRealisable": {
                    "type": "array",
                    "items": {
                      "type": "array",
                      "items": {
                        "type": "string"
                      }
                    }
                  }
                },
                "required": [
                  "notAllowed",
                  "notRealisable"
                ]
              }
            },
            "required": [
              "mode"
            ],
            "description": "Contracts and implement statements: the mode and the rows that differ"
          },
          "test": {
            "type": "object",
            "properties": {
              "options": {
                "type": "object",
                "properties": {
                  "limit": {
                    "type": "number"
                  },
                  "sample": {
                    "type": "object",
                    "properties": {
                      "n": {
                        "type": "number"
                      },
                      "seed": {
                        "type": "number"
                      }
                    },
                    "required": [
                      "n",
                      "seed"
                    ]
                  },
                  "timeoutMs": {
                    "type": "number"
                  },
                  "expect": {
                    "type": "string",
                    "enum": [
                      "equivalent",
                      "yes_to_yes",
                      "no_to_no"
                    ],
                    "description": "The direction of the decision check; `yes_to_yes` with `pls`"
                  },
                  "parsimonious": {
                    "type": "boolean",
                    "description": "`expect parsimonious` given"
                  },
                  "levin": {
                    "type": "boolean",
                    "description": "`expect levin` given"
                  },
                  "pls": {
                    "type": "boolean",
                    "description": "`expect pls` given"
                  },
                  "mode": {
                    "type": "string",
                    "enum": [
                      "concrete",
                      "abstract",
                      "both"
                    ]
                  },
                  "witnesses": {
                    "type": [
                      "number",
                      "string"
                    ],
                    "description": "Witnesses per yes-instance and map block, or the string `all`"
                  },
                  "seed": {
                    "type": "number",
                    "description": "Seed of the witness draws"
                  }
                },
                "required": [
                  "limit",
                  "timeoutMs",
                  "expect",
                  "parsimonious",
                  "levin",
                  "pls",
                  "mode",
                  "witnesses",
                  "seed"
                ],
                "description": "The options, with defaults filled in"
              },
              "summary": {
                "type": "object",
                "properties": {
                  "instances": {
                    "type": "number",
                    "description": "Source instances in the family"
                  },
                  "decided": {
                    "type": "number",
                    "description": "Instances decided on both sides: the n of Tested (n instances)"
                  },
                  "source": {
                    "type": "object",
                    "properties": {
                      "yes": {
                        "type": "number"
                      },
                      "no": {
                        "type": "number"
                      }
                    },
                    "required": [
                      "yes",
                      "no"
                    ]
                  },
                  "target": {
                    "type": "object",
                    "properties": {
                      "yes": {
                        "type": "number"
                      },
                      "no": {
                        "type": "number"
                      }
                    },
                    "required": [
                      "yes",
                      "no"
                    ]
                  },
                  "failures": {
                    "type": "number",
                    "description": "Failing instances"
                  },
                  "timeouts": {
                    "type": "number"
                  },
                  "errors": {
                    "type": "number"
                  },
                  "kinds": {
                    "type": "object",
                    "additionalProperties": {
                      "type": "number"
                    },
                    "description": "Failures by kind"
                  },
                  "maps": {
                    "type": "object",
                    "additionalProperties": {
                      "type": "object",
                      "properties": {
                        "checked": {
                          "type": "number"
                        },
                        "failed": {
                          "type": "number"
                        }
                      },
                      "required": [
                        "checked",
                        "failed"
                      ]
                    },
                    "description": "Witness-map checks by block name"
                  },
                  "depends": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "text": {
                          "type": "string",
                          "description": "The `depends` statement"
                        },
                        "groups": {
                          "type": "number",
                          "description": "Groups of instances that agree on its source predicates"
                        },
                        "compared": {
                          "type": "number",
                          "description": "Groups with two or more instances: those that test it"
                        },
                        "failed": {
                          "type": "number",
                          "description": "Instances whose image differs from their group"
                        }
                      },
                      "required": [
                        "text",
                        "groups",
                        "compared",
                        "failed"
                      ]
                    },
                    "description": "Per `depends` statement of the reduction; absent when it has none"
                  },
                  "levels": {
                    "type": "array",
                    "items": {
                      "type": "string",
                      "enum": [
                        "concrete",
                        "abstract"
                      ]
                    }
                  },
                  "complete": {
                    "type": "boolean",
                    "description": "True if these are all the instances the generator has"
                  },
                  "subject": {
                    "type": "string",
                    "enum": [
                      "problem"
                    ],
                    "description": "A test on a problem: source counts the answers of the encoding, target those of the reference"
                  },
                  "warnings": {
                    "type": "array",
                    "items": {
                      "type": "string"
                    },
                    "description": "A test on a problem: the sanity checks that found something; a test on a reduction: the FPT growth warning (warnings, not failures)"
                  },
                  "claims": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "text": {
                          "type": "string",
                          "description": "The claim, such as `size elements <= k*k + k`"
                        },
                        "checked": {
                          "type": "number",
                          "description": "Instances on which it was checked"
                        },
                        "failed": {
                          "type": "number",
                          "description": "Instances above the bound"
                        }
                      },
                      "required": [
                        "text",
                        "checked",
                        "failed"
                      ]
                    },
                    "description": "Per claim of the reduction (M16); absent when it has none"
                  },
                  "growth": {
                    "type": "object",
                    "properties": {
                      "byK": {
                        "type": "array",
                        "items": {
                          "type": "object",
                          "properties": {
                            "k": {
                              "type": "number"
                            },
                            "exponent": {
                              "type": "number"
                            },
                            "instances": {
                              "type": "number"
                            }
                          },
                          "required": [
                            "k",
                            "exponent",
                            "instances"
                          ]
                        },
                        "description": "Per value of the source parameter with three or more source sizes: the fitted exponent of the image size (elements) in the source size (elements)"
                      },
                      "warn": {
                        "type": "boolean",
                        "description": "True if the exponent grows with k (the FPT warning)"
                      }
                    },
                    "required": [
                      "byK",
                      "warn"
                    ],
                    "description": "When the source problem declares a parameter (M16)"
                  },
                  "renamed": {
                    "type": "object",
                    "properties": {
                      "dropped": {
                        "type": "number",
                        "description": "Instances left out as renamings of earlier ones"
                      },
                      "exact": {
                        "type": "boolean",
                        "description": "False if some key was the refined colouring, not the exact form"
                      }
                    },
                    "required": [
                      "dropped",
                      "exact"
                    ],
                    "description": "M21, `up to renaming.`"
                  },
                  "balance": {
                    "type": "object",
                    "properties": {
                      "yes": {
                        "type": "number",
                        "description": "Yes-instances kept"
                      },
                      "no": {
                        "type": "number",
                        "description": "No-instances kept"
                      },
                      "dropped": {
                        "type": "number",
                        "description": "Instances dropped to balance, undecided ones included"
                      }
                    },
                    "required": [
                      "yes",
                      "no",
                      "dropped"
                    ],
                    "description": "M21, `balance.`"
                  }
                },
                "required": [
                  "instances",
                  "decided",
                  "source",
                  "target",
                  "failures",
                  "timeouts",
                  "errors",
                  "kinds",
                  "maps",
                  "levels",
                  "complete"
                ]
              },
              "rows": {
                "type": "array",
                "items": {
                  "type": "object",
                  "properties": {
                    "index": {
                      "type": "number",
                      "description": "Position in the family, from 0"
                    },
                    "name": {
                      "type": "string",
                      "description": "The instance block, with `instances from`"
                    },
                    "facts": {
                      "type": "array",
                      "items": {
                        "type": "string"
                      },
                      "description": "The source instance"
                    },
                    "source": {
                      "type": "string",
                      "enum": [
                        "yes",
                        "no",
                        "unknown"
                      ]
                    },
                    "concrete": {
                      "type": "string",
                      "enum": [
                        "yes",
                        "no",
                        "unknown"
                      ]
                    },
                    "abstract": {
                      "type": "string",
                      "enum": [
                        "yes",
                        "no",
                        "unknown"
                      ]
                    },
                    "reference": {
                      "type": "string",
                      "enum": [
                        "yes",
                        "no",
                        "unknown"
                      ],
                      "description": "A test on a problem: the reference's answer"
                    },
                    "sourceSize": {
                      "type": "object",
                      "properties": {
                        "elements": {
                          "type": "number"
                        },
                        "facts": {
                          "type": "number"
                        }
                      },
                      "required": [
                        "elements",
                        "facts"
                      ]
                    },
                    "targetSize": {
                      "type": "object",
                      "properties": {
                        "elements": {
                          "type": "number"
                        },
                        "facts": {
                          "type": "number"
                        }
                      },
                      "required": [
                        "elements",
                        "facts"
                      ]
                    },
                    "counts": {
                      "type": "object",
                      "properties": {
                        "source": {
                          "type": "number"
                        },
                        "target": {
                          "type": "number"
                        }
                      },
                      "required": [],
                      "description": "With `expect parsimonious`: the numbers of solutions on each side"
                    },
                    "parameter": {
                      "type": "object",
                      "properties": {
                        "source": {
                          "type": "number"
                        },
                        "target": {
                          "type": "number"
                        }
                      },
                      "required": [],
                      "description": "M16: the parameters of the source and of the image, when declared"
                    },
                    "outcome": {
                      "type": "string",
                      "enum": [
                        "pass",
                        "fail",
                        "unknown",
                        "error"
                      ]
                    },
                    "failures": {
                      "type": "array",
                      "items": {
                        "type": "object",
                        "properties": {
                          "kind": {
                            "type": "string",
                            "enum": [
                              "yes-to-no",
                              "no-to-yes",
                              "abstract-concrete",
                              "forward-not-extendable",
                              "backward-not-solution",
                              "forward-not-solution",
                              "count-mismatch",
                              "no-solution",
                              "dependency",
                              "reference-mismatch",
                              "parameter-bound",
                              "size-bound",
                              "error"
                            ]
                          },
                          "level": {
                            "type": "string",
                            "enum": [
                              "concrete",
                              "abstract"
                            ]
                          },
                          "message": {
                            "type": "string"
                          },
                          "input": {
                            "type": "array",
                            "items": {
                              "type": "string"
                            },
                            "description": "Witness maps: the witness the map was applied to; dependency: the image atoms only in the first instance of the group"
                          },
                          "derived": {
                            "type": "array",
                            "items": {
                              "type": "string"
                            },
                            "description": "Witness maps: the atoms the map derived; dependency: the image atoms only in this instance"
                          }
                        },
                        "required": [
                          "kind",
                          "message"
                        ]
                      }
                    },
                    "mapChecks": {
                      "type": "number"
                    },
                    "note": {
                      "type": "string"
                    },
                    "overBudget": {
                      "type": "boolean",
                      "description": "Unknown because a quantified decision ran out of solver calls"
                    },
                    "timeMs": {
                      "type": "number"
                    }
                  },
                  "required": [
                    "index",
                    "facts",
                    "source",
                    "sourceSize",
                    "outcome",
                    "failures",
                    "timeMs"
                  ]
                },
                "description": "Every instance that did not pass"
              },
              "coverage": {
                "type": "object",
                "properties": {
                  "rules": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "block": {
                          "type": "string",
                          "description": "`rules`, or a witness-map block such as `forward concrete`"
                        },
                        "runs": {
                          "type": "number",
                          "description": "Times the block ran: instances, or witnesses for a map"
                        },
                        "rules": {
                          "type": "array",
                          "items": {
                            "type": "object",
                            "properties": {
                              "k": {
                                "type": "number",
                                "description": "The rule's number in the block, from 1"
                              },
                              "line": {
                                "type": "number",
                                "description": "Its line in the project file"
                              },
                              "text": {
                                "type": "string",
                                "description": "Its text, on one line"
                              },
                              "fired": {
                                "type": "number",
                                "description": "Runs on which it derived something; 0: never"
                              }
                            },
                            "required": [
                              "k",
                              "line",
                              "text",
                              "fired"
                            ]
                          },
                          "description": "Every rule with a body"
                        }
                      },
                      "required": [
                        "block",
                        "runs",
                        "rules"
                      ]
                    }
                  },
                  "rows": {
                    "type": "array",
                    "items": {
                      "type": "object",
                      "properties": {
                        "gadget": {
                          "type": "string"
                        },
                        "params": {
                          "type": "object",
                          "additionalProperties": {
                            "type": "number"
                          }
                        },
                        "rows": {
                          "type": "number",
                          "description": "Rows of the relation that stood in for the placed gadget"
                        },
                        "used": {
                          "type": "number",
                          "description": "Rows that some solution of some image took"
                        },
                        "unused": {
                          "type": "array",
                          "items": {
                            "type": "array",
                            "items": {
                              "type": "string"
                            }
                          },
                          "description": "The rows no image took, as atoms"
                        }
                      },
                      "required": [
                        "gadget",
                        "rows",
                        "used",
                        "unused"
                      ]
                    },
                    "description": "Per placed gadget (abstract level only)"
                  },
                  "rowsNote": {
                    "type": "string",
                    "description": "Why rows were not covered: the abstract level did not run"
                  }
                },
                "required": [
                  "rules"
                ],
                "description": "M20, tests on a reduction: which rules fired and which relation rows were used"
              }
            },
            "required": [
              "options",
              "summary",
              "rows"
            ],
            "description": "Tests: the options, the summary, and the instances that did not pass"
          },
          "known": {
            "type": "object",
            "properties": {
              "expected": {
                "type": "object",
                "properties": {
                  "answer": {
                    "type": "string",
                    "enum": [
                      "yes",
                      "no"
                    ]
                  },
                  "count": {
                    "type": "number"
                  }
                },
                "required": []
              },
              "answer": {
                "type": "string",
                "enum": [
                  "yes",
                  "no",
                  "unknown",
                  "error"
                ]
              },
              "count": {
                "type": "number",
                "description": "The number of solutions, when a count was expected"
              },
              "witness": {
                "type": "array",
                "items": {
                  "type": "string"
                },
                "description": "One solution of a yes-instance of a plain problem"
              }
            },
            "required": [
              "expected",
              "answer"
            ],
            "description": "Instances with `expect` statements: what was expected and what the encoding gave"
          }
        },
        "required": [
          "name",
          "kind",
          "status"
        ]
      }
    }
  },
  "required": [
    "gadgetlab",
    "format",
    "clingo",
    "clingoWasm",
    "files",
    "ok",
    "diagnostics",
    "objects"
  ]
}
```
<!-- /generated -->

## Exporting a check

`gadgetlab export` checks one gadget, property or contract and writes each clingo call it made as
a standalone `.lp` file in `--out` (default: the current directory). With one call the file is
`<name>.lp`; otherwise `<name>.1.lp`, `<name>.2.lp`, and so on, in the order of the calls. Each
file starts with a header:

```text
% GadgetLab check export: contract or2_spec, call 1 of 2: realised relation
% result:   Verified
% tool:     gadgetlab 0.1.0, format 1, clingo-wasm 0.6.0 / clingo 5.8.1
% check:    sha256:...
% command:  clingo or2_spec.1.lp -n 0 --project
% expected: SATISFIABLE, 6 models
% model:    state(a,ff) state(b,ff) state(base,bb) state(f,ff) state(out,ff) state(t,tt)
```

Run the command from the directory of the file. A relation call enumerates all models, projected
onto `state/2` and `summary/2`, and expects exactly the listed models. A query call expects only
SATISFIABLE or UNSATISFIABLE, because the first model found may differ between clingo versions.

In the workbench, **Show program** in the results panel shows the same files and command lines,
and exports them.

For an instance of a quantified problem in a test, and for a `qsat` query, the export holds the
calls of the quantified solver in the order it made them, at most 200 per decision.

## Deciding instances

`gadgetlab decide` answers, for every `instance` block of the project or for the named ones,
whether it is a yes-instance of its problem.

```text
instance needs_x : qdnf2: yes-instance (quantified solver, 3 solver calls, shortcut)
  a winning choice of the first `exists` block: true(x)
instance two_a : qdnf2: no-instance (quantified solver, 2 solver calls, shortcut)
```

An instance of a problem with an `encoding` takes one solver call, and one solution is printed.
An instance of a quantified problem goes through the quantified solver; see
[Quantified problems](quantified.md) for what the second line shows.

| Option        | Effect                                                                        |
| ------------- | ----------------------------------------------------------------------------- |
| `--json`      | Print `{ "instances": [ { "name", "problem", "quantified", "answer", … } ] }` |
| `--calls <n>` | The limit on solver calls per quantified decision (default 20,000)            |

The exit code is 0 if every instance is decided, and 1 if an answer is Unknown or an error.

## Starting a problem

`gadgetlab new problem <name> --shape <shape> --witness <witness>` prints a new problem, the
problem wizard of the app: shapes `graph`, `digraph`, `cnf`, `numbers`, `sets`, `schedule`;
witnesses `subset`, `colouring`, `assignment`, `order`. `--pred edge=adj` renames a predicate,
and `--blocks` leaves out the version line. See [Writing a problem you can trust](trust.md).

## Running a synthesis

`gadgetlab synth` runs the synthesis blocks of a project, all of them or the named ones, and
prints each result and the gadget found. `--json` prints the results for agents, with the gadget
block's text ready to append. The exit code is 0 when every search ended "found" or "none", and
1 when one was Unknown or failed. See [Finding gadgets automatically](synthesis.md).

## Writing LaTeX

`gadgetlab tex` checks the project and writes its write-up into a directory (`tex` by default):
a TikZ figure and a relation table for every gadget and instance of the project's own file (or
the named blocks), `summary.tex` with what was checked, and `writeup.tex`, which inputs them all
and compiles with pdflatex. `--no-tests` leaves the tests out of the check and of the summary.
See [Write-ups in LaTeX](latex.md).

## Shrinking a failure

`gadgetlab shrink <project.gdg> <test>` runs the test, takes its smallest failing instance (or
`--instance n`, counted from 1), and shrinks it to a small instance that fails the same way,
staying in the test's family unless `--any` is given. It prints the result and the instance as
an `instance` block. `--json` prints `{ status, message, kind, original, facts, row, within,
consts, tried }`. The exit code is 0 when the instance was shrunk or is already small, 1 when
the test has no such failure. See [How much a test shows](evidence.md).

## Explaining a false query

`gadgetlab explain <project.gdg> <gadget> --query "sat(…)"` prints a minimal set of the
gadget's facts that makes the query false; `--row "…"` does the same for an interface state,
given with all its atoms. `--assuming <block>` applies the `assuming` of a contract or property.
`--json` prints `{ status, message, facts, elements, total, solverCalls }`. The exit code is 0
when explained, 1 when the query is true or the state realisable. See
[Properties and contracts](properties.md#why-is-it-false).

## Review notes

`gadgetlab notes` lists the review notes of a project: the rounds, the proof sketch with the
blocks that implement each step, the open threads and the rest, and malformed note lines.
`--json` prints them for agents: each thread has its `id`, `kind`, `author`, `status`,
`steps`, `block`, `anchorLine`, `text`, `replies`, and `waitingFor` (`ai` when the last word is
the human's). `--prompt` checks the project and prints the hand-off for the next round.
`--stamp` checks the project and writes the `%@ checked` stamp into the file. With
`--round <text>` it first adds a round line by `--author` (`ai` by default). `--round <text>`
without `--stamp` adds only the round line, with no check: that is how an AI ends its round.
`--check` checks the project (with the cache) and shows the status of each sketch step: the
worst status among the blocks that implement it, where a reduction counts by the tests on it
(`verified`, `tested`, `refuted`, `error`, `unknown`, `not-run`, or `missing` without a block);
with `--json`, each sketch entry has `status` and `blocks`. The hand-off of `--prompt` includes
the same statuses and the evidence of every failing check.
`--no-tests` leaves the tests out of the check. See [Reviewing with an AI](review.md).

## Working with Claude Code

`gadgetlab init [<dir>]` prepares a folder for Claude Code: it adds a GadgetLab section to
`CLAUDE.md` (between `<!-- gadgetlab:begin -->` and `<!-- gadgetlab:end -->`, replaced when
you run it again) and writes the skill `.claude/skills/gdg-review/SKILL.md`, which `--force`
rewrites. Both name this checkout's command line and help pages by their full paths.

`gadgetlab take <project.gdg>` takes the author's hand-off: the newest copy of the project in
the downloads folder (`name.gdg`, `name(1).gdg`, `name (1).gdg` or `name-1.gdg`) that is newer
than the project file. The folder is `$GADGETLAB_DOWNLOADS`, else `$XDG_DOWNLOAD_DIR`, else the
desktop's downloads folder, else `~/Downloads`; `--from <file|dir>` names a file or folder. It
refuses a text that is not a project, a copy equal to the project, and a version with fewer
rounds (`--force` takes it anyway). It keeps the old file as `<project>.gdg.bak`, writes the new
one, and prints the rounds it adds, the history it drops (threads, replies, rounds or sketch
steps; a warning) and the line diff. `--json` prints `{ status: taken|none|same|older|invalid,
message, from, backup, current, revision, rounds, dropped, added, removed, diff }`. The exit code
is 0 when taken, 1 when there was nothing to take. See
[Working with Claude Code](claude-code.md).
