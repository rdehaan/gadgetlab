<!-- Draft for the Help area (milestone 3). The table is to be generated from LINT_CODES in core. -->
# Lint codes

The lint pass runs before any solver call. An error blocks the checks of the block it is in, and
of the blocks that depend on it.

| Code | Rule | Severity |
| --- | --- | --- |
| L01 | A reserved name is defined outside the block that owns it | Error |
| L02 | `#show`, `#minimize`, `#maximize` or a weak constraint in a user block | Error |
| L03 | A Lua script defines `main` | Error |
| L04 | Duplicate block name, duplicate sub-block, or unknown sub-block for the block kind | Error |
| L05 | A ground fact in `facts` uses an undeclared predicate, a wrong arity, or a value outside its declared sort | Error |
| L06 | Choice rule or disjunction in `rules`, `parts`, `forward` or `backward` | Error |
| L07 | Unknown gadget, instance or port in `place`, `glue`, `expose`, `param`, or `implement` | Error |
| L08 | A gadget placed in a composite or reduction belongs to a different problem than its host or target | Error |
| L09 | A composite contains itself, directly or through other composites | Error |
| L10 | A stub without exactly one `exact` contract | Error |
| L11 | Witness maps or abstract test mode on a problem with quantified blocks | Error |
| L12 | A witness predicate has two or more `elem` arguments and no `observe` rules exist | Warning |
| L13 | The problem has no unary predicate for some element kind | Warning |
| L14 | A declared port occurs in no fact | Warning |

## Reserved names and their owners

| Name | May be defined in |
| --- | --- |
| `state/2`, `summary/2` | `observe`, `spec`, `combine` |
| `place/2`, `glue/2`, `param/3` | `parts`, `rules` |
| `expose/2` | `parts` |
| `out/1` | `rules` |
| `pos/3` | `layout` |
| `wit/1`, `nowit/1` | `forward concrete` |
| `st/2`, `nost/2` | `forward abstract` |
| `port/1`, `child/2`, `at/2`, `rep/2`, sort names, `gl_*` | nowhere: the tool generates them |
