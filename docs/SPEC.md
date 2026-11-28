<!-- Exported from the GadgetLab specification doc (https://claude.ai/artifact/7EZ1Xi1ewANKR9gNbYZdES) on 2026-11-13. This file is the source of truth for the build (see CLAUDE.md). -->

# GadgetLab: specification and build plan

2026-11-12 · Ronald de Haan

## 1. Summary

GadgetLab is a static browser app for designing reduction gadgets, checking their local correctness exhaustively, and composing them into nested designs and full reductions. It is released under the MIT licence.

This document is written to be handed to Claude Code as the build spec. Sections 2 to 7 define the model and the language; sections 8 to 10 define the app; section 12 gives the build order.

**Decisions fixed with the author**

- **Language:** every block body is plain clingo ASP, including clingo's embedded Lua. A thin layer of block structure and declarations sits around it.
- **Numeric data:** weights, durations and budgets are supported in v1 through clingo integers and aggregates.
- **Global checking:** contract-level composition, plus bounded end-to-end tests of a reduction on small source instances.
- **Witness maps:** forward and backward solution maps are part of v1 and are checked by the same tests.
- **Names:** the tool is GadgetLab and project files end in `.gdg`.

**Design principles**

1. **One model for every problem.** An instance is a finite set of ground facts over a declared signature. Graphs, formulas and schedules differ only in signature and in how the canvas draws them.
2. **Text is canonical.** The project is one plain-text file. The canvas is a structured editor that reads and writes that text.
3. **Every check is a reproducible clingo program.** Any check can be exported as a standalone `.lp` file with its command line, and re-run with native clingo.
4. **Status is honest.** "Verified" means exhaustively checked for this finite object. "Tested" means bounded evidence over the instances tried.
5. **No server.** Everything runs client-side, so one static build runs on GitHub Pages, on any static host, or from a local web server.

**Out of scope for v1**

- Parametric gadget families as first-class objects. The design leaves room: rule-generated content is already legal, and shows read-only on the canvas.
- Gap, optimisation and counting properties.
- Export of proof obligations or write-ups.
- Real-time collaboration or any backend.

## 2. Core concepts and semantics

The model has six kinds of objects: problems, instances, gadgets, properties and contracts, reductions, and tests. Each is a block in the project file, and each has a precise meaning in terms of answer sets.

### Problems

A problem P is given by:

- **Sorts.** The built-in sort `elem` for instance elements (vertices, variables, jobs), the built-in `int`, and user-declared finite value sorts such as `sign = {pos, neg}`.
- **Instance signature.** Predicates with sorted arguments, such as `edge(elem, elem)` or `dur(elem, int)`.
- **Witness signature.** Predicates that carry a solution, such as `col(elem, color)`.
- **Encoding.** A clingo program. An instance I is a yes-instance iff the encoding together with I has an answer set.
- **Fragment encoding (optional).** The encoding used for open fragments, that is, gadgets. It defaults to the encoding. It is needed when the encoding has global constraints (a budget, connectivity, machine capacity) that only make sense on a whole instance.
- **Default observe rules and view (optional).** How gadgets of this problem expose state, and how the canvas draws them.

Sorts matter for one reason: only `elem` arguments are renamed when a gadget is instantiated, and only `elem` constants can be glued.

### Instances

An instance is a named, closed set of facts over a problem's instance signature. It can be drawn, solved, fed to a reduction, and used in tests.

### Gadgets

A gadget G over a problem P has named **ports** (elements exposed to the outside), **observe rules**, and a body of one of three kinds:

- **Concrete:** a set of facts over P's instance signature.
- **Composite:** instances of other gadgets, with ports glued together.
- **Stub:** no body, only a contract. Used for top-down design.

Observe rules derive **interface atoms** from the witness. There are two kinds:

- `state(p, v)`: the state of port p. Glued ports must agree on their state.
- `summary(k, v)`: a gadget-wide quantity, such as a cost or a load. Summaries are combined by explicit rules when gadgets are composed.

The **interface relation** of G is the single semantic object that everything else refers to:

```latex
R_G \;=\; \{\, M|_{\mathrm{iface}} \;:\; M \in \mathrm{AS}\big(\Pi_P^{\mathrm{frag}} \cup F_G \cup \mathrm{Ports}_G \cup \mathrm{Obs}_G\big) \,\}
```

Here F is the gadget's fact set, Ports is the set of `port(p)` facts, Obs is the observe rules, and the restriction keeps only `state/2` and `summary/2` atoms. R is a finite set of finite sets of ground atoms.

### Properties and contracts

A **property** is a closed formula about a gadget, built from finite quantifiers and satisfiability queries. It is checked exhaustively.

A **contract** is a specification S of the interface relation, with a mode: `exact` (R = S), `sound` (R is a subset of S), or `complete` (R is a superset of S). A stub's exact contract stands in for it during composition.

### Composition

A composite has two semantics, and the tool can compare them:

- **Concrete:** flatten to one fact set by renaming elements apart and identifying glued ports. Then compute R as above.
- **Abstract:** replace each child by its exact relation. Join the children on equal state at glued ports, and apply the composite's combine rules to summaries.
- **Refinement check:** abstract R equals concrete R.

Abstract composition is sound only under a **compositionality condition**: the interface atoms capture every interaction between a gadget and its surroundings. This holds automatically for constraint-satisfaction-style encodings, where each constraint is triggered by one fact and the observe rules determine the witness on each port. For other problems the user supplies a fragment encoding and summaries. The tool does not prove the condition; the refinement check tests it on each composite.

### Reductions and tests

A **reduction** from P to Q is a deterministic ASP program. It maps a P-instance to gadget placements, glue, and extra facts, which expand to a Q-instance.

A **test** runs a reduction on a bounded family of source instances. It checks that each source instance is a yes-instance iff its image is.

### What each status means

| Status | Meaning |
| --- | --- |
| Verified | Holds for this finite object, by exhaustive search, relative to the encoding and the solver |
| Verified, assuming stubs | As above, but some children are unimplemented stubs whose contracts were taken on trust |
| Refuted | A counterexample was found and can be displayed |
| Tested (n instances) | No counterexample among the n instances tried |
| Stale | An input changed since the last run |
| Unknown | Timeout or resource limit reached |

## 3. Project file format

A project is one UTF-8 text file (extension `.gdg`) made of top-level blocks whose sub-block bodies are plain clingo. The layer around clingo is deliberately small: block headers, sort and signature declarations, a formula syntax for properties, and a few reserved predicates.

### Block overview

```
gadgetlab 1                          % format version, first line
include "<https url, relative path or std:<name>>".

problem  <name> { sorts{}? instance{} witness{}
                  ( encoding{} | (exists{} | forall{})+ check{} )
                  fragment{}? reference{}? (parameter{} | parameter <pred>.)? observe{}? view{}? }
instance <name> : <problem> { facts{} layout{}? [expect yes|no.] [expect count <n>.] }
gadget   <name> : <problem> { params{}? ports{} facts{} observe{}? layout{}? }
gadget   <name> : <problem> composite { params{}? ports{} parts{} facts{}? observe{}? combine{}?
                                        layout{}? [mode both|abstract|concrete.] }
gadget   <name> : <problem> stub { ports{} }
contract <name> on <gadget> exact|sound|complete { assuming{}? ( spec{} | table{} ) }
property <name> on <gadget> [for <param> in <domain>, ...] { assuming{}? <formula>. }
implement <stub> by <gadget> [with <stub port> -> <gadget port>, ...].
reduction <name> : <problem> -> <problem> { rules{} accept{}?
                                            [forward concrete{}] [forward abstract{}]
                                            [backward concrete{}] [backward abstract{}]
                                            [depends <pred>, ... on <pred>, ... .]*
                                            [parameter <= <bound>.] [size [facts|elements] <= <bound>.]* }
synthesis <name> : <problem> { ports{} fixed{}? [inner <a>..<b>.] [use <pred>, ... .] [ints <a>..<b>.]
                                 [facts <n>.] [minimise elements|facts, ... .] }
generator <name> { instances{} }
test     <name> on <reduction>|<problem> { ( instances{} | instances from <name>, ... .
                                           | instances from <generator>|std:<name> [with <c> = <v>, ...]. )
                                           <option>. ... }
```

### Sub-block contents

| Sub-block | Content | Notes |
| --- | --- | --- |
| `sorts` | `color = {r, g, b}.` | The tool injects `color(r). color(g). color(b).` into every program for that problem |
| `instance`, `witness` | `edge(elem, elem). dur(elem, int).` | Argument sorts: `elem`, `int`, or a declared sort |
| `encoding`, `fragment` | Any clingo program | No `#show`; the tool controls projection |
| `exists`, `forall`, `check` | Clingo programs | Quantified alternative to `encoding`; see section 7 |
| `reference` | Any clingo program, may call Lua | A second, independent decider, used by tests on the problem; see section 6 (added in M14) |
| `parameter` | Clingo deriving `param/1` | The problem's parameter, derived from the instance; see section 6 (added in M16) |
| `observe` | Clingo rules with heads `state/2` or `summary/2` | May use witness atoms, instance facts, and `port/1` |
| `params` | `w = 3. k = 2.` | Integer parameters with default values |
| `ports` | `a. b. in(1). out.` | Ground terms naming elements; become `port/1` facts |
| `facts` | Clingo, normally ground facts | Rules are legal; see canvas rules in section 8 |
| `parts` | Clingo deriving `place/2`, `glue/2`, `expose/2`, `param/3` | See section 5 |
| `combine` | Clingo over `child/2` atoms | See section 5 |
| `assuming` | Integrity constraints over interface atoms | See section 4 |
| `spec` | Clingo whose projected answer sets are the allowed interface states | See section 4 |
| `table` | One interface state per statement | See table syntax below |
| `rules` | Clingo deriving `place/2`, `glue/2`, `out/1`, `param/3` | See section 6 |
| `accept` | Integrity constraints over `child/2` atoms | See section 6 |
| `forward`, `backward` | Clingo deriving witness maps | See section 6 |
| `instances` | Clingo program; one source instance per answer set | See section 6 |
| `fixed` | Clingo, normally ground facts | Facts every candidate of a synthesis has; see section 5 (added in M17) |
| `layout` | `pos(a, 40, 120).` | Written by the canvas; never affects semantics |
| `view` | Drawing declarations | See below |

### Reserved names

- `port/1`, `state/2`, `summary/2`, `child/2`, `place/2`, `glue/2`, `expose/2`, `param/3`, `out/1`, `at/2`, `pos/3`.
- `wit/1`, `nowit/1`, `st/2`, `nost/2`, `rep/2`, for witness maps.
- Every sort name, as a unary predicate.
- The instance name `self` inside a composite.
- The prefix `gl_`, for tool-generated atoms.

A lint pass rejects user rules that define reserved names outside the block that owns them.

### Default observe rules

If neither the gadget nor its problem has an `observe` block, the tool generates one. For each witness predicate w with exactly one `elem` argument, it emits `state(P, w(V1, ..., Vn)) :- port(P), w(P, V1, ..., Vn).`

Witness predicates with two or more `elem` arguments have no default. The lint pass warns that such a problem needs hand-written observe rules.

### View declarations

The view tells the canvas how to draw facts and witnesses. Every line is optional, because defaults are derived from the signature.

```
view {
  vertex node(X)      shape circle.
  vertex clause(X)    shape square.
  link   edge(X,Y)    undirected.
  link   prec(X,Y)    directed.
  link   lit(C,I,X,S) from C to X label (I,S).
  attr   dur(X,D)     label "d=" D.
  paint  col(X,C)     fill C palette { r: red. g: green. b: blue. }.
  paint  in(X)        ring.
  paint  pick(X,Y)    bold.
}
```

A line `formula clause(C) lit(C,I,X,S) var(X) pos neg.` (added in M15) declares the formula renderer: the clause predicate, the literal predicate (whose arguments include the clause and the variable, both `elem`, a sign of a declared sort, and optionally an `int` position), one or more variable predicates (one group each, such as quantifier blocks), and the two sign values. The canvas and the reduction viewer then draw the instance as clauses of literal chips coloured by the witness, and its edits are ordinary fact edits.

A line `grid coord(C,I,J).` (added in M16) declares the grid renderer: the predicate that puts an element C in row I and column J. Every other fact whose first argument is a cell is listed inside it, and witness atoms with the same cell and arguments are marked.

Default rules when no line applies:

- A unary `elem` predicate is a vertex kind.
- A predicate with exactly two `elem` arguments is a link. Its other arguments form the label.
- A predicate with one `elem` argument and other arguments is an attribute shown beside the vertex.
- A predicate with three or more `elem` arguments is a hyperedge, drawn as a small node linked to its members in argument order.
- Witness atoms follow the same rules and are drawn as an overlay.

Problems should declare one unary predicate per element kind, so that isolated elements can exist. The lint pass warns otherwise.

### Program assembly

Every check assembles one clingo program from these parts, in this order: sort facts, encoding or fragment, facts, port facts, observe rules, query constraints, and `#show` lines for the projection.

The assembler keeps a source map from assembled lines back to block and line. Clingo errors and warnings are reported at the user's own text positions.

### Parsing needs

The tool needs four small parsers, and no full clingo parser:

1. A block parser that matches braces while respecting clingo strings and comments.
2. A ground-term parser, for reading answer sets and simple facts.
3. A statement splitter that recognises ground facts (with `;` pools and `..` intervals) and integrity constraints.
4. A formula parser for properties.

Everything else is delegated to clingo, including the meaning of non-fact statements in `facts` blocks.

### Lexical rules and names

- **Comments.** Clingo's own: `%` to end of line and `%* ... *%`. They are valid everywhere, also between blocks.
- **Block names.** They match `[a-z][A-Za-z0-9_]*` and are unique across the whole project, whatever the kind of block. Layer keywords are not reserved inside clingo bodies.
- **Order.** Top-level blocks may appear in any order, and forward references are allowed.
- **Sub-blocks.** Each appears at most once, in any order. The exceptions are the `exists` and `forall` sequence, where order is the quantifier prefix, and the four witness-map blocks.
- **Block ends.** A sub-block body ends at its matching `}`. Matching skips clingo strings, comments, and `#script ... #end.` sections.
- **Layer statements.** `include`, `implement`, `mode`, test options, and formulas end with a full stop.
- **Element and port names.** Ground clingo terms: constants, integers, and function terms. Strings are not allowed.
- **Version.** The first line is required. An unknown version is an error that names the supported versions.

### Parameters

- A gadget's `params` block declares integer parameters with defaults. Stubs have no parameters in v1.
- Parameter values are passed as `-c name=value` when grounding that gadget's `facts`, `observe` and `parts` blocks.
- A default is overridden by `param(I, K, V)` where the gadget is placed, or by a `for` clause on a property.
- A composite passes its own parameters down by writing `param/3` rules in its `parts` block.
- Relations are computed and cached per parameter tuple. Contracts are checked at the default values.

### Table syntax

A `table` body lists interface states. Each statement is a whitespace-separated list of ground interface atoms and ends with a full stop. The statement `empty.` denotes the state with no atoms. A table with no statements denotes the empty relation.

```
table {
  state(a,tt) state(b,ff) state(out,tt).
  state(a,ff) state(b,ff) state(out,ff) summary(cost,2).
}
```

### Includes

- `include` statements come directly after the version line. Included blocks are read-only in the app and share the project's single namespace; a name clash is an error.
- An `https` URL works everywhere. A relative path resolves against the including file: on disk in the CLI, and in the app against the URL or the opened folder the project came from. If neither exists, the app reports that the include cannot be resolved.
- Includes may nest. Each file is loaded once, so cycles are harmless.
- Fingerprints cover included text, so no lock file is needed. The app caches included files for offline use and shows their fetch time with a refresh button.
- `include "std:<name>".` (added in M15) loads a file of the bundled standard library, `library/std/<name>.gdg` in the repository. It works offline in the CLI and the app and is versioned with the app. A library file includes other library files only by `std:`. Library blocks are named after their problem (`col3`, `col3_palette`), so that several can be included together.

### Lua scripting

- `#script (lua) ... #end.` sections are allowed in any clingo body. Their functions are called from rules with clingo's `@name(...)` syntax.
- A script must not define `main`. The tool drives grounding and solving itself, and the lint pass rejects scripts that try to.
- Script functions must be deterministic. Script text is part of the fingerprint.
- Python scripts are not available in the WebAssembly build. Clingo's own error for them is shown at the script's position.

### Lint rules

The lint pass runs on every edit, before any solver call. Errors block the checks that depend on the offending block.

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
| L11 | Witness maps, abstract test mode, or `expect parsimonious`, `levin` or `pls` on a problem with quantified blocks | Error |
| L12 | A witness predicate has two or more `elem` arguments and no `observe` rules exist | Warning |
| L13 | The problem has no unary predicate for some element kind | Warning |
| L14 | A declared port occurs in no fact | Warning |
| L15 | A `depends` statement names a predicate that is not in the instance signature of its problem (added in M13) | Error |
| L16 | `expect levin` without both concrete witness maps, `expect pls` without a backward map, or `expect parsimonious` or `levin` in mode abstract (added in M13) | Error |
| L17 | A test on a problem without a `reference`, with an option for reductions only (`mode`, `levin`, `pls`), or with `expect parsimonious` when the reference derives no witness predicate; `expect count` on an instance of a problem with quantified blocks (added in M14) | Error |
| L18 | A parameter that names no unary `int` instance predicate, is declared both ways, or whose `parameter` sub-block derives no `param/1`; a claim `parameter <= …` whose target has no parameter, or a bound that uses `k` when the source has none (added in M16) | Error |
| L19 | A synthesis block whose `use` names no instance predicate, with no property or contract on it, whose inner elements have no unary element predicate to be, or with a target the search cannot use (a `for` sweep, `qsat` or `count`) (added in M17) | Error |
| L20 | A malformed review note (a `%@` line): an unknown keyword, a thread without an id or author, a reply to an unknown id, a duplicate id, a stray continuation line, or a sketch step the sketch does not define (added in M19) | Warning |
| L21 | A test that names a generator wrongly: `std:` or `with` naming something other than one generator block, a `with` constant the generator does not declare, or `balance` or `up to renaming` with instance blocks (added in M21) | Error |

Some conditions can only be detected when a block is grounded: a `rules`, `parts`, `forward` or `backward` block with zero or several answer sets, and rule-derived facts that violate L05. These are reported as errors of the same codes at that time.

### Review notes

Added in M19, agreed with the author as a convention of comments, so that the language itself is unchanged. A line whose first non-blank characters are `%@` is a **review note**: part of the review loop in which a human author proves a reduction on paper and an AI builds and revises the project. Notes are clingo comments: no check reads them, a note line inside a block body is left out of assembled programs, and block texts are compared without note lines, so editing a note makes no result stale.

- A header is `%@`, one space and a keyword; a continuation line is `%@` and at least two spaces; `%@` alone is an empty line of the text.
- `round <n> (ai|human): <text>`: one round of the review. The highest number is the revision.
- `sketch S<n>: <text>`: a step of the author's proof sketch.
- `implements S<n>, …`: the block below or around it implements these steps.
- `<kind> #<id> (ai|human[, open|resolved]) [S<n>, …]: <text>`, with kinds `question`, `change` and `todo` (open by default) and `note` and `highlight` (no status by default): a thread. `reply #<id> (ai|human): <text>` adds to it.
- `checked <n>: <block>=<status>:<hash> …`: the stamp of a hand-off, every block of the file with its status (`none` without a current result) and a hash of its text without note lines.
- A thread directly above a block (with only note lines between) belongs to the block; inside a block body it belongs to the block and points at the next line that is not a comment, or (added in M22) at every line up to a later `end #<id>` line in the same block; a thread followed by an empty line is about the project.

Core parses the notes (`parseNotes`), computes their edits (add, reply, resolve, round, stamp), the overview of what changed since the stamp, and the hand-off text, which starts with the protocol an AI follows. The grammar and the protocol are in the AI reference; the guide page "Reviewing with an AI" walks through the gallery example `review_sat3_to_is.gdg`.

## 4. Properties and contracts

Local correctness is stated in two forms: properties, which are quantified formulas over satisfiability queries, and contracts, which pin down the whole interface relation. Both are decided exhaustively, so a pass is a proof for that finite gadget.

### Property formulas

```
formula  ::= ('forall' | 'exists') Var {',' Var} 'in' domain ':' formula
           | formula ('<->' | '->' | '|' | '&') formula
           | '!' formula
           | '(' formula ')'
           | 'sat' '(' literals ')'        % some solution satisfies all the literals
           | 'forced' '(' literals ')'     % every solution satisfies all the literals
           | term ('=' | '!=' | '<' | '<=' | '>' | '>=') term

term     ::= ... | 'count' '(' literals ')'   % the number of solutions satisfying the literals (M13)
domain   ::= '{' term {',' term} '}'  |  int '..' int  |  sortname
literals ::= clingo body literals, comma-separated
```

Variables are upper-case, as in ASP. They are substituted into the literals as ground terms before any solver call. Literals may mention interface atoms, witness atoms, and instance facts. Precedence, from tightest: `!`, `&`, `|`, `->`, `<->`, quantifiers.

The example from the brief, for a two-input OR gadget in 3-colouring:

```
property or2_iff on or2 {
  forall A, B in {tt, ff}:
    sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).
}
```

A numeric example, for a gadget with a cost summary and an integer parameter:

```
property cover_cost on edge_gadget for w in 1..4 {
  forall K in 0..8: sat(summary(cost,K)) -> K >= w.
}
```

The `for` clause sweeps gadget parameters. The property is checked once per binding, and the result is shown per binding.

An optional `assuming { ... }` sub-block holds integrity constraints that restrict the solutions considered, for example `:- state(a,bb).` to say the surroundings never put the base colour on port a.

### How properties are evaluated

1. **Compute the interface relation once.** Enumerate answer sets projected to interface atoms (`--project`, all models). Cache the table.
2. **Classify each query.** A `sat` or `forced` query whose literals are all interface atoms is answered by table lookup. Any other query costs one clingo call, with each literal L added as `:- not L.`
3. **Expand quantifiers in TypeScript.** Enumerate bindings with short-circuiting. Memoise query results by ground text.
4. **Report.** On failure, show the falsifying binding of the outermost universal variables, the truth value of each query, and a witness for each true query.

`forced(L1, ..., Ln)` is evaluated as the conjunction of `!sat(not Li)`.

`count(L1, ..., Ln)` (added in M13) is an integer term: the number of solutions of the gadget, as answer sets projected onto the witness signature and the interface atoms, that satisfy all the literals. It costs one enumerating solver call, up to the row limit, and needs the gadget's facts, so it is not available on stubs or abstract sides. It states the gadget lemma of a parsimonious reduction: `count(...) <= 1` for every port state.

Limits are configurable, with defaults of 100,000 table rows and 5,000 solver calls per property. If the table limit is hit, every query falls back to a solver call. Hitting a limit yields status Unknown, never Verified.

For stubs, and for composites evaluated abstractly, only interface-only queries are allowed. The checker reports a clear error otherwise.

### Contracts

A contract states what the interface relation is. It has two body forms:

- `spec { ... }` A clingo program over `state/2` and `summary/2`, with helper predicates allowed. Sort facts and `port/1` facts are injected. Its projected answer sets are the allowed interface states.
- `table { ... }` An explicit list of interface states, in the table syntax of section 3.

```
contract or2_spec on or2 exact {
  assuming { :- state(P,bb), port(P), P != base. }
  spec {
    val(tt; ff).
    1 { state(a,V)   : val(V) } 1.
    1 { state(b,V)   : val(V) } 1.
    1 { state(out,V) : val(V) } 1.
    :- state(out,tt), state(a,ff), state(b,ff).
    :- state(out,ff), state(a,tt), state(b,tt).   % this gadget forces out when both inputs are true
    state(t,tt). state(f,ff). state(base,bb).
  }
}
```

The check enumerates both sides and compares them as sets. Rows only in R are reported as "realisable but not allowed". Rows only in S are reported as "allowed but not realisable". Each row of the first kind can be painted on the canvas as a witness.

### Which relation stands in for a child

In abstract composition the tool never chooses between contracts. The rule is fixed:

- A concrete child is represented by its own computed relation. Its contracts are claims about that relation, not substitutes for it.
- A composite child is represented by its abstract relation if its mode includes abstract, and by its concrete relation otherwise.
- A stub is represented by its single `exact` contract, restricted by that contract's `assuming` block.
- An implemented stub is still represented by its contract. The `implement` check is what ties the contract to the implementation.

`sound` and `complete` contracts are checkable claims in v1 and never stand in for a child.

### Explaining a false query or an unrealisable row

Added in milestone 20 (spec §13, "Explanations for unrealisable interface states"). For a concrete gadget, a false ground `sat(…)` query, or an interface state that is not in the relation (such as a row a contract allows but the gadget does not realise), is explained by a set of the gadget's facts that rules it out on its own. The gadget's program is assembled with a subset of its ground facts and the requirement (`:- not L.` per literal, or the state exactly), and facts are removed while it stays unsatisfiable: elements other than ports with all their facts, then single facts other than kind facts, then kind facts that no kept fact needs. The app offers it as **why?** in counterexamples and contract diffs and selects the facts on the canvas; the CLI as `gadgetlab explain`. This is deletion-based minimisation over facts, not unsatisfiable cores of clingo, which the WebAssembly build does not expose.

### Freezing a relation

The relation panel has a "Freeze as contract" action. It writes the current table into a `table` contract. From then on, any edit that changes the relation turns the contract red, which gives regression protection while a gadget is being reworked.

### Explore queries

Explore mode is the interactive counterpart of properties and is not saved in the file. The user pins witness values or port states on the canvas. The tool then shows, per element, which values remain possible (brave consequences) and which are forced (cautious consequences), using clingo's `--enum-mode=brave` and `--enum-mode=cautious`.

## 5. Composition and nesting

A composite is itself a gadget, so composition nests to any depth, and every level can be checked either against its children's contracts or against the fully flattened structure.

*Figure in the [original document](https://claude.ai/artifact/7EZ1Xi1ewANKR9gNbYZdES): composite evaluation · two paths, one check.*

The abstract path needs only the children's contracts, so it runs before any gadget is drawn. The concrete path needs every child implemented and is the ground truth.

### The parts block

The `parts` block is a clingo program with exactly one answer set. The tool reads four predicates from it:

| Atom | Meaning |
| --- | --- |
| `place(G, I)` | An instance named I of gadget G |
| `glue((I1,P1), (I2,P2))` | Port P1 of I1 and port P2 of I2 are the same element |
| `expose((I,P), Q)` | Port P of I is port Q of the composite |
| `param(I, K, V)` | Instance I gets value V for parameter K |

Ground facts in `parts` are editable on the canvas. Rules are legal and are how regular structures are written in text, for example a chain of n instances.

A composite may also have a `facts` block with extra facts. In it, `at(I, P)` names port P of child I, a composite port name stands for itself, and any other constant is a new element owned by the composite.

```
gadget clause3 : col3 composite {
  ports { in(1). in(2). in(3). t. f. base. }
  parts {
    place(or2, o1). place(or2, o2).
    glue((o1,out), (o2,a)).
    expose((o1,a), in(1)). expose((o1,b), in(2)). expose((o2,b), in(3)).
    expose((O,K), K) :- O = (o1;o2), K = (t;f;base).
  }
  facts {
    edge(t,f). edge(f,base). edge(t,base).          % palette, so states are defined here too
    edge(at(o2,out), f). edge(at(o2,out), base).    % force the final output to true
  }
}
```

### Concrete evaluation: flattening

1. Instantiate each child recursively. Element e of instance I becomes `at(I, e)`; nesting gives `at(I, at(J, e))`. Only `elem`-sorted arguments are renamed.
2. Ground each child's facts with its parameter values. Cache by gadget and parameter tuple.
3. Build equivalence classes of elements from `glue` and `expose` with union-find. Two child ports exposed under one name are thereby glued.
4. Pick a representative per class: the composite port name if there is one, otherwise the least member in term order.
5. Rewrite all facts to representatives, add the composite's own facts, and remove duplicates.
6. Keep a provenance map from each element to its instance path and local name, for display.

The composite's `observe` rules then run on the flattened facts, exactly as for a concrete gadget.

### Abstract evaluation

Each child is replaced by a relation table, chosen by the rule at the end of section 4. The tool generates this program:

```
% data: gl_inst(I,G), gl_row(G,R), gl_cell(G,R,A), gl_glue(I1,P1,I2,P2), gl_expose(I,P,Q)

1 { gl_pick(I,R) : gl_row(G,R) } 1 :- gl_inst(I,G).
child(I,A) :- gl_pick(I,R), gl_inst(I,G), gl_cell(G,R,A).

% glued ports carry the same set of states
:- gl_glue(I1,P1,I2,P2), child(I1,state(P1,V)), not child(I2,state(P2,V)).
:- gl_glue(I1,P1,I2,P2), child(I2,state(P2,V)), not child(I1,state(P1,V)).

% composite ports inherit state
state(Q,V) :- gl_expose(I,P,Q), child(I,state(P,V)).

% plus the user's combine block, for example:
% summary(cost,K) :- K = #sum { C,I : child(I,summary(cost,C)) }.

#show state/2.  #show summary/2.
```

The composite's own `facts` block is handled as an implicit concrete child named `self`. Its ports are the child ports and composite ports it mentions, and it is glued accordingly.

Glue between two ports that are both exposed, or glue chains through several children, are closed transitively before the program is generated.

### Observe and combine

A composite can define its interface twice: `observe` rules over the flattened witness, and `combine` rules over `child/2` atoms. Port states need neither, because they are inherited through `expose`. Summaries need both, and the refinement check confirms that the two definitions agree.

### Refinement check

For each composite the tool can compare the abstract and the concrete relation as sets. A pass means the contract-level reasoning is exact for this composite. A failure lists the differing rows and usually points to an interaction that the interface atoms do not capture.

Flattening a large composite can be expensive. A composite may therefore carry one statement `mode both.`, `mode abstract.` or `mode concrete.`; the default is `both`. With `mode abstract.` the status reads "Verified (abstract, unrefined)". With `mode concrete.` the composite's relation is always computed from the flattened facts, and no refinement check is run.

### Stubs and top-down design

A stub has ports and an exact contract but no body. The intended workflow is:

1. Declare stubs for the gadgets the reduction needs, each with the relation it should have.
2. Compose the stubs, and check the composite's properties abstractly.
3. Implement each stub with a concrete gadget or with a further composite of stubs.
4. Write `implement <stub> by <gadget>.` The tool then checks that the implementation's relation equals the stub's contract, under the stated port renaming.
5. Once every stub is implemented, flattening uses the implementations and the refinement checks become available.

### Synthesis

Added in milestone 17. A `synthesis` block describes a space of concrete gadgets over a problem; the properties and contracts written `on` it, as if it were a gadget, are its target. Running it (explicitly, like a test; never as part of `check`, which reports the block and its targets as not checked) finds the smallest gadget in the space that meets every target, or shows that there is none.

**The space.** `ports` as in a gadget; `fixed` facts that every candidate has; `inner A..B.` inner elements named `x(1)`, `x(2)`, … (another letter when a port starts with x; default 0..2); facts of the predicates named in `use p, q.`, whose `elem` arguments range over the ports and the inner elements, sort arguments over the sort's values and `int` arguments over `ints A..B.` (default 0..2), at most `facts N.` of them (default 8). A predicate that the view draws as an undirected link is tried in one orientation and without loops. Each inner element gets a kind, the problem's single unary `elem` predicate or one of those listed in `use`, and must occur in an added fact.

**Size.** Elements (ports and inner elements) and added facts, compared in the order of `minimise elements, facts.` (the default) or `minimise facts, elements.`

**The search.** Sizes are tried in order. For each size, a counterexample-guided loop runs: one clingo program guesses a candidate; the candidate is checked with the relation and query programs of sections 2 and 4; and the reason it fails becomes a constraint of the guess program. A solution that the target needs and the candidate lacks (a row of an `exact` or `complete` contract, or a `sat` query that must be true) is required of later candidates through a renamed copy of the problem's fragment encoding, observe rules and the target's `assuming`, read against the candidate's facts. A solution that the candidate has and the target forbids (a row outside an `exact` or `sound` contract, or a `sat` query that must be false) is recorded, and later candidates must break it: a constraint of the encoding it violates, an atom no choice rule supports, or a choice bound it breaks. A property is expanded into a propositional formula over its ground `sat` queries (`forced` becomes negated `sat` queries), and the guess program chooses the queries' truth values within the formula. Inner elements are ordered by the number of added facts they occur in, which removes their symmetry. Every learned constraint is necessary, so the first size with a passing candidate is the smallest within the space, and a space without one is answered "none".

The copies need the encoding in a guess-and-check form: witness atoms from choice rules only, no disjunction, no directive other than `#defined`. Otherwise the search excludes each failed candidate on its own and says so.

**Results.** `found` with the gadget's facts, its relation, and a gadget block named `<synthesis>_found`, after the ordinary checks of every target have verified it; `none`; or `unknown` when a limit (solver calls, candidates guessed, the timeout per call) was reached or the search was cancelled. A result is evidence about the space, not about gadgets outside it.

### Status propagation

Each result records what it depended on. A composite property checked abstractly is Verified only if every child contract it used is Verified. If some children are unimplemented stubs, the status is "Verified, assuming stubs: ..." with the list. Editing any dependency marks the result Stale.

## 6. Reductions and bounded end-to-end tests

A reduction is a clingo program that turns a source instance into gadget placements, and a test checks yes/no agreement between source and image over a bounded family of instances. A passing test is evidence, not proof, and the UI always says so.

### The rules block

The `rules` block sees the source instance as facts, plus the sort facts of both problems. It must have exactly one answer set; the lint pass flags choice rules and unstratified negation. The tool reads:

| Atom | Meaning |
| --- | --- |
| `place(G, I)` | Instance I of gadget G in the target instance |
| `glue((I1,P1), (I2,P2))` | Identify two ports |
| `param(I, K, V)` | Parameter value for an instance, computed from source data |
| `out(F)` | Add fact F to the target instance verbatim; `at(I,P)` inside F names a port |

Target facts are only written through `out`, so source and target signatures may share predicate names.

```
reduction sat3_to_col3 : sat3 -> col3 {
  rules {
    place(palette, pal).
    place(varg, v(X))    :- var(X).
    place(clause3, c(C)) :- clause(C).
    glue((v(X),S), (c(C),in(I))) :- lit(C,I,X,S).
    glue((G,K), (pal,K)) :- place(_,G), G != pal, K = (t;f;base).
  }
}
```

Numeric reductions use ordinary clingo arithmetic and aggregates, for example `param(j(X), d, 2*W) :- weight(X,W).` or `out(budget(N+2*M)) :- N = #count{X : var(X)}, M = #count{C : clause(C)}.`

### Expansion

Expansion grounds the rules with the source facts, reads the four predicates, and then flattens exactly as for a composite (section 5). The result is a target instance with a provenance map. An expanded instance can be opened, drawn, solved, and saved as a named `instance` block.

### Test blocks

```
test small on sat3_to_col3 {
  instances {
    #const n = 3.  #const m = 3.
    var(x(1..n)).  clause(c(1..m)).
    1 { lit(C,I,X,S) : var(X), sign(S) } 1 :- clause(C), I = 1..3.
  }
  sample 2000 seed 1.
  timeout 10.
  expect equivalent.
  mode both.
}
```

| Option | Default | Meaning |
| --- | --- | --- |
| `instances { ... }` | none | Clingo program. Each answer set, projected to the source signature, is one source instance |
| `instances from a, b.` | none | Names of `instance` blocks; an alternative to the generator |
| `limit N.` | 1000 | Take the first N answer sets, in solver order |
| `sample N seed S.` | off | Take N answer sets with `--rand-freq=1 --sign-def=rnd --seed=S`; not a uniform sample. Replaces `limit` |
| `timeout T.` | 10 | Seconds per instance and per solver call |
| `expect E, ... .` | `equivalent` | `equivalent`, `yes_to_yes` or `no_to_no`: which direction to check; since M13 also `parsimonious`, `levin` and `pls`, see "Kinds of reduction" below |
| `mode M.` | `both` | `concrete`, `abstract` or `both`: how the target is decided. The default is `concrete` when the target has quantified blocks |
| `witnesses N.` | 20 | Witnesses tried per yes-instance and per witness-map block; `witnesses all.` enumerates them (M13) |
| `instances from G [with c = v, ...].` | none | The family of generator block G (M21), with its `#const` defaults overridden by `-c`; `std:<name>` names a library generator, loaded without an include line |
| `up to renaming.` | off | One instance per class under renaming of elements (M21); a canonical form, exact up to 5040 renamings per instance |
| `balance.` | off | Decide the source instances first and keep equal numbers of yes and no, as many as the smaller side has, in family order (M21) |

Symmetry breaking in the generator is the user's job and is ordinary ASP; since M21, `up to renaming.` removes renamed duplicates exactly.

**Generator blocks** (added in M21, agreed with the author). `generator <name> { instances { … } }` holds an `instances` program whose `#const` lines are defaults. A test names it with `instances from <name> [with c = v, ...].`; the program is solved with those constants as `-c`, with the sort facts of the problem the test reads, and projected onto that problem's instance signature, so one generator serves every problem with the same signature. `instances from std:<name>` names a generator of the standard library (`library/std/gen_*.gdg`, each holding one generator block named after its file), loaded as if included. A undirected link of the problem's view counts as one fact for `up to renaming` whatever its direction. `balance` and `up to renaming` are reported in the summary (`balance`, `renamed`).

### Per-instance pipeline

1. Decide the source instance with the source problem's encoding.
2. Expand the reduction.
3. Decide the target instance.
4. Compare, and record target size (elements and facts) and timings. If both are yes-instances, check the witness maps.

In **concrete** mode, step 3 solves the flattened target with the target problem's full encoding. This is the ground truth.

In **abstract** mode, step 3 solves the contract-level program of section 5 over the placed gadgets, plus the reduction's optional `accept { ... }` block. The `accept` block holds global constraints over `child/2` atoms, such as a budget on summed costs. Abstract mode works with stubs, so a reduction design can be tested before any gadget is drawn.

The `accept` block sees the source instance, `place/2`, `out/1` and `child/2`. A budget check reads, for example, `:- out(budget(K)), #sum { C,I : child(I, summary(cost,C)) } > K.`

In **both** mode, a disagreement between abstract and concrete is reported as its own failure kind. It means the contract-level argument is wrong even if the reduction happens to be right.

### Results

The test panel shows:

- A summary: instances run, yes and no counts on each side, failures, timeouts.
- A table of instances with source answer, target answer, target size, and time. Failures sort first.
- A plot of target size against source size, to make growth visible.
- For any row, a reduction viewer: source instance on the left, target on the right, with gadget instances as collapsible groups. Selecting a gadget instance shows its instance name, which carries the source elements it came from.
- Witness overlays on both sides when both are yes-instances.

A failing instance can be saved as a named `instance` block with one click, so it becomes a permanent regression case.

### Witness maps

A reduction may carry up to four witness-map blocks, and every test checks the ones that exist. A forward map turns a source witness into a partial target witness. A backward map turns a target witness into a source witness. Each can be written at the concrete level, over witness atoms, or at the abstract level, over interface states of placed gadgets.

| Block | Sees as facts | Derives | Checked in |
| --- | --- | --- | --- |
| `forward concrete` | Source instance, source witness, `place/2` | `wit(A)` and `nowit(A)`: target witness atom A must be true, or false | Concrete mode |
| `forward abstract` | Source instance, source witness, `place/2` | `st(I,A)` and `nost(I,A)`: interface atom A of placed instance I must hold, or not hold | Abstract mode |
| `backward concrete` | Source instance, `place/2`, the target witness as `wit(A)` facts, `rep/2` | Source witness atoms | Concrete mode |
| `backward abstract` | Source instance, `place/2`, the chosen interface states as `st(I,A)` facts | Source witness atoms | Abstract mode |

All four blocks also see the sort facts of both problems. Each must have exactly one answer set per input.

**Naming target elements.** Inside `wit` and `nowit`, element e of placed instance I is written `at(I, e)`, with nested `at` for elements of nested composites. Glued elements have several such names, and any of them may be used:

- In `forward concrete`, the tool resolves each name to its class representative.
- In `backward concrete`, each target witness atom is supplied once per combination of names of its elements. `rep(N, R)` relates every name N to its representative R.
- If that expansion would exceed 200,000 facts, only representative-named facts are supplied. The tool then reports that the block must use `rep/2`.

**Semantics.**

- Forward maps are partial, because a proof usually fixes port states and only claims that gadget internals can be completed. The check passes iff the target has a solution in which every `wit` or `st` atom holds and no `nowit` or `nost` atom holds. In abstract mode the solution is one of the contract-level program, including `accept`.
- Backward maps are total. The derived atoms are taken as the complete source witness, with every other witness atom false. The check passes iff that witness is a solution of the source instance.
- In abstract mode, a target witness is an answer set of the contract-level program, that is, one chosen interface state per placed gadget.

**Procedure.** For each yes-instance, the test draws up to `witnesses` source witnesses and up to `witnesses` target witnesses, using randomised solver heuristics with the test's seed. It applies each existing block and runs the check above. One solver call is needed per witness and block.

**Failures.** "Forward map not extendable" and "backward map not a solution" are reported as their own failure kinds, beside answer mismatches. Each failure records the instance, the input witness, and the derived atoms. The reduction viewer paints the input witness on one side and the derived atoms on the other.

Witness maps are not available when either problem has quantified blocks.

### Kinds of reduction

Added in milestone 13. A test checks a Karp reduction by default. The `expect` option takes one or several values, separated by commas: at most one direction, and any of the following. `parsimonious` and `levin` include `equivalent`; `pls` stands alone.

| Value | Checks | Failure kind |
| --- | --- | --- |
| `parsimonious` | On every yes-instance, the source and the concrete target have the same number of solutions (answer sets projected onto the witness signature, enumerated) | "numbers of solutions differ" |
| `levin` | Both concrete witness maps exist (L16), and the forward map is total: its `wit` atoms, every other target witness atom false, solve the target | "forward map not a solution" |
| `pls` | Every source instance has a solution (the encoding states local optimality), the decision is checked as `yes_to_yes`, and a backward map is required (L16) and applied to the target witnesses | "source instance without a solution" |

A reduction may also hold statements `depends T1, ... on S1, ... .`, with instance predicates of the target before `on` and of the source after it, or `on nothing`. Each states that the expanded image restricted to the Ti is a function of the source instance restricted to the Si. After all instances of a test have run, they are grouped by their source facts over the Si; within a group, every image must have the same facts over the Ti as the first, or the instance fails with "image depends on more than declared". The summary reports, per statement, the groups, those with two or more instances, and the failures, and the message says when a statement was not exercised. This states compilability (nu-comp) reductions, whose fixed part may depend only on the fixed part of the source and a size bound, and prediction-preserving reductions, which map examples and concepts separately.

None of these checks covers running time or size bounds; they stay in the proof.

### Parameters and claims about the image

Added in milestone 16, so that W[1]-hardness proofs and kernels can be stated and tested as such.

**Parameters.** A problem names its parameter with the statement `parameter p.`, where `p(int)` is an instance predicate and the parameter is K of the instance's fact `p(K)`, or with a sub-block `parameter { … }` that derives exactly one `param(N)` from the instance (one solver call). An instance without exactly one value is an error of the test that meets it.

**Claims.** A reduction may state `parameter <= B.` and `size <= B.`, `size facts <= B.` or `size elements <= B.` The bound B is an integer expression over `k`, the source's parameter, and `n`, the source's size in the claim's measure, with `+`, `-`, `*`, `/` (rounding down), `^` and parentheses. Every test checks each claim on every instance it expands: the image's parameter, or its number of facts or elements, must not exceed B. A violation is a failure ("parameter above its bound", "size above its bound"), and the summary counts each claim's checks and failures. Whether the image's parameter is a function of k alone is not checked: for a kernel it is not. Where it holds, a `depends` statement on the parameter's predicate states it.

**FPT growth.** When the source declares a parameter, a test fits, per value of k with at least three distinct source sizes, the exponent e of image elements ~ (source elements)^e by least squares on logarithms. If e rises with k (over three or more values, by more than 0.25 each and at least 1 in all), the test warns that the image looks like n^g(k), not f(k)·poly(n). The warning is evidence, never a failure, and says so.

None of these checks covers running time.

### Coverage and shrinking

Added in milestone 20 (FUTURE.md priority 7), without a language change.

**Coverage.** Every test on a reduction records, per rule with a body of `rules` and of each witness-map block, on how many runs it fired: the program that grounds the block also holds a probe `gl_fired(k) :- <body>.` per rule. At the abstract level it records, per placed gadget and parameter tuple, which rows of the relation that stood in for it some solution of some image used: the brave consequences of `gl_used(G,R) :- gl_pick(I,R), gl_inst(I,G).`, taken in the decision call when no witnesses are drawn and in one more call otherwise, and no longer once every row is used. The result reports both (`test.coverage` in the CLI JSON), and a passing test's message names the gaps. A gap is not a failure: it says which parts of the reduction the test is no evidence about.

**Shrinking.** A failing instance of a test can be shrunk, explicitly (a row action, `gadgetlab shrink`): greedy delta debugging removes elements with all their facts (halves, then smaller groups), then single facts other than the kind facts of remaining elements, then lowers `int` arguments, and keeps a step only when the instance still fails with the same failure kind. By default every step stays in the test's family: the generator, with each of its `#const` values or a smaller one, must have an answer set equal to the candidate up to a renaming of elements, which one solver call per constant tuple decides. Allowing any instance drops this condition, and the result says that it may lie outside the family. A `dependency` failure does not shrink.

### Known answers and tests on a problem

Added in milestone 14, so that an encoding bug shows up at the problem, before any reduction is
written.

**Known answers.** An `instance` block may hold `expect yes.`, `expect no.` and `expect count N.`,
each at most once and consistent with each other (`expect count 0.` means no). Such an instance
is checked like a property, automatically on edit within the 2-second budget: it is decided with
the encoding, and for a count its solutions are enumerated, projected onto the witness signature
(as `expect parsimonious` counts them), up to the table row limit. The status is Verified or
Refuted; a Refuted known answer shows the answer, a solution or the count found. Instances without
`expect` have no check of their own.

**The reference decider.** A problem may hold `reference { … }`: a second decider in plain clingo,
written to be trusted by reading, such as a brute force. It may call Lua functions. When it holds a
`#script (lua)` section, the tool prepends a Lua script that defines a global table `instance`,
mapping each instance predicate name to the list of its facts' argument lists, with integers as
Lua numbers and every other term as its clingo text. The reference sees the sort facts and the
instance facts; it is used only by tests on the problem.

**Tests on a problem.** `test <name> on <problem>` takes its family exactly like a test on a
reduction (`instances`, `instances from`, `limit`, `sample`, `timeout`). Per instance it decides
with the encoding and with the reference, and fails with "encoding and reference disagree" when
the answers differ; `yes_to_yes` and `no_to_no` check one direction. With `expect parsimonious` it
also compares the numbers of solutions on the witness signature, which needs a reference that
derives witness predicates. `mode`, `levin` and `pls` do not apply (L17). The results reuse the
test panel: the instance table shows the encoding's and the reference's answers, and any instance
can be saved as an `instance` block.

**Sanity checks.** A test on a problem also reports, as warnings in its message and never as
failures: an encoding that never said no (or never yes) on the family; a witness predicate that
is true in no solution of any instance; and, for a problem with a `fragment`, an instance where
the fragment has no solution but the encoding has one (a fragment may only drop constraints).

**The problem wizard.** The app's New problem dialog and `gadgetlab new problem` write a complete
problem from a shape (graph, directed graph, CNF formula, numbers, set system, schedule) and a kind
of witness (subset, colouring, assignment, order): signature, guess, `% TODO` lines for the
constraints, a reference skeleton, observe rules, a view, two known-answer stubs and a test on the
problem. The text is generated by core.

```
reduction sat3_to_col3 : sat3 -> col3 {
  rules { ... }
  forward abstract {
    st(v(X), state(pos,tt)) :- true(X).
    st(v(X), state(pos,ff)) :- var(X), not true(X).
  }
  backward abstract {
    true(X) :- st(v(X), state(pos,tt)).
  }
  forward concrete {
    wit(col(at(pal,t),r)). wit(col(at(pal,f),g)). wit(col(at(pal,base),b)).
    wit(col(at(v(X),pos),r)) :- true(X).
    wit(col(at(v(X),pos),g)) :- var(X), not true(X).
  }
  backward concrete {
    true(X) :- var(X), wit(col(at(v(X),pos),C)), wit(col(at(pal,t),C)).
  }
}
```

## 7. Quantified problems

Problems above NP can be written in two ways: as a native disjunctive encoding that clingo solves in one call, or as a sequence of quantified blocks that the tool evaluates by nested solving.

### Native disjunctive encodings

Clingo decides disjunctive programs, which reach the second level of the hierarchy. A user who writes a saturation encoding in the ordinary `encoding` block needs no further support. Everything in sections 4 to 6 applies unchanged.

### Quantified blocks

For readability, and for levels beyond the second, a problem may replace `encoding` with an alternating sequence of blocks followed by a `check` block. The semantics follows ASP with quantifiers (Amendola, Ricca and Truszczyński, 2019).

```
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
```

With blocks Q1 B1, ..., Qk Bk and check C, an instance I is a yes-instance iff: Q1 answer set M1 of B1 with I, Q2 answer set M2 of B2 with I and M1, and so on, such that C with I and M1 to Mk has an answer set.

### Evaluation

The quantified solver is a recursive procedure behind the same engine interface as plain solving:

1. **Existential level:** enumerate answer sets of the block under the current context; succeed on the first that makes the rest true.
2. **Universal level:** search for an answer set that makes the rest false; succeed if there is none.
3. **Shortcut for a final universal level with a deterministic check:** rewrite each integrity constraint `:- B.` of the check into `gl_viol :- B.`, add `:- not gl_viol.`, and solve once together with the universal block. An answer set is a counterexample.
4. **Memoise** on the projected context, and stop at the configured call budget with status Unknown.

The shortcut applies when the check has no choice rules, disjunction or unstratified negation. The statement splitter detects this conservatively; otherwise the solver falls back to nested enumeration.

A counterexample-guided refinement loop can later replace nested enumeration for the two-level case without changing the interface. It is not required for gadget-sized inputs.

### Gadgets over quantified problems

Local lemmas for such reductions are usually about the check relation, not about the alternation. So gadgets use a **flattened reading** by default: every block is treated as existential, and the interface relation is the set of jointly consistent interface states.

- `sat(...)` and `forced(...)` in properties use the flattened reading.
- `qsat(...)` uses the quantified reading on the gadget's facts, for the rare local lemma that needs it.
- Formula quantifiers over port states already express statements such as "for every state of the universal ports there is a state of the output".

In tests, source and target instances of quantified problems are decided with the quantified solver. Known answers of their instances are decided the same way; `expect count` is not available (L17). A `reference` of a quantified problem is decided by one plain clingo call, so it is typically a disjunctive (saturation) encoding. Abstract mode for quantified targets is out of scope for v1; such tests run in concrete mode. `expect parsimonious`, `levin` and `pls` need solutions of both problems and are not available either (L11); `depends` statements are.

### Gallery example: 2-colouring extension

The quantified gallery example reduces for-all-exists 3-CNF to 2-colouring extension: given a graph and a set of marked vertices, does every 2-colouring of the marked vertices extend to a proper 3-colouring? [Szeider (2005)](https://www.ac.tuwien.ac.at/files/pub/Szeider05.pdf) shows that this problem is Π2P-complete.

```
problem qcnf2 {                      % for all X there is Y: a 3-CNF formula holds
  sorts    { sign = {pos, neg}. }
  instance { avar(elem). evar(elem). clause(elem). lit(elem, int, elem, sign). }
  witness  { true(elem). }
  forall   { { true(X) } :- avar(X). }
  check    {
    { true(X) } :- evar(X).
    ok(C) :- lit(C,_,X,pos), true(X).
    ok(C) :- lit(C,_,X,neg), not true(X).
    :- clause(C), not ok(C).
  }
}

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

% gadgets palette, varg, or2 and clause3 exactly as in section 11, declared over colext2

reduction qcnf2_to_colext2 : qcnf2 -> colext2 {
  rules {
    place(palette, pal).
    place(varg, v(X))    :- avar(X).
    place(varg, v(X))    :- evar(X).
    place(clause3, c(C)) :- clause(C).
    glue((v(X),S), (c(C),in(I))) :- lit(C,I,X,S).
    glue((G,K), (pal,K)) :- place(_,G), G != pal, K = (t;f;base).
    out(pre(at(v(X),pos))) :- avar(X).               % the universal player colours pos directly
    out(node(u0)). out(pre(u0)).                     % u0 fixes which of r and g means true
    out(edge(u0, at(pal,f))). out(edge(u0, at(pal,base))).
  }
}
```

The extra vertex `u0` is adjacent to `f` and `base`, so its colour is the colour of `t`. A universal variable is then true iff its `pos` vertex gets the same colour as `u0`. Without `u0`, the existential player could choose which of the two colours means true, and the reduction would be wrong.

I checked this reduction by brute force with native clingo on 300 random small instances, with no mismatch. Gadgets belong to one problem in v1, so the four gadgets are repeated over `colext2`; the example ships them through an included library file.

## 8. User interface

The app is a single-page workbench with four regions: a project tree, a split canvas and text editor, a results panel, and a console. The interaction goal is a tight loop: edit a gadget, and see its interface relation and property results change within a second.

### Regions

| Region | Position | Content |
| --- | --- | --- |
| Project tree | Left | Problems, instances, gadgets, contracts and properties (nested under their gadget), reductions, tests; a status badge on each |
| Editor | Centre | Tabs, one per object; each tab is a resizable split of canvas and text |
| Results | Right | Relation table, property list, explore controls, test results; content follows the active tab |
| Console | Bottom | Clingo diagnostics mapped to source positions, solver log, job queue with cancel buttons |

A toolbar holds: new, open, save, export, share link, undo, redo, run all checks, settings, and help. Light and dark themes follow the system setting.

### Canvas for concrete gadgets and instances

The palette of tools comes from the problem's view: one tool per vertex kind and per link kind, plus select and pan.

- **Add:** click empty space with a vertex tool to add an element. The tool names it automatically (`n1`, `n2`, with a prefix per kind) and inserts the fact.
- **Link:** drag from one element to another with a link tool. Value arguments are requested in a small inline form.
- **Hyperedge:** with a hyperedge tool, click the members in argument order, then press Enter.
- **Edit:** select, marquee-select, move, delete, duplicate, copy and paste (also between gadgets of the same problem), rename with F2.
- **Attributes:** numeric and value attributes are edited inline on the label or in an inspector.
- **Ports:** press P or use the context menu to toggle port status. Ports show a distinct outline and their port name.
- **View:** zoom, pan, fit, snap to grid, align, mirror and rotate the selection, automatic layout.
- **Undo and redo:** one shared history for canvas and text edits.

Every interaction has a keyboard path, and the fact table (below) is a fully keyboard-driven alternative to drawing.

### Fact table

Every concrete object also has a table view: one tab per predicate, one row per fact, with typed cells. It works for any signature, including ones that draw poorly as graphs, and it is the fallback renderer when no drawing rule fits.

Renderers are plug-ins behind one interface (facts and witness in, edit operations out). v1 ships the graph canvas and the fact table. A Gantt renderer for schedules and a formula renderer for CNF are natural later additions.

### Canvas for composites

- Child instances are boxes with their ports as pins on the border. Dragging a gadget from the project tree places an instance.
- Dragging between pins adds glue. Dragging a pin to the composite's border exposes it.
- Double-click a box to open the child; a breadcrumb shows the nesting path.
- A toggle switches between the box view and the flattened view. The flattened view draws the full structure, grouped by instance, read-only.
- Stubs are drawn with a dashed border. Implemented stubs show the implementing gadget's name.

### Text and canvas synchronisation

The text is the source of truth. The rules are:

1. The canvas shows the ground facts obtained by grounding the block with clingo. So pools, intervals and rules all display correctly.
2. A canvas edit becomes a minimal text edit. Adding inserts one fact statement. Deleting removes one fact statement.
3. If the deleted fact came from a pooled or interval statement, that statement is first expanded into single facts.
4. Facts produced by non-fact rules are drawn with a lock mark and cannot be edited on the canvas. A "materialise" action replaces the rules with their ground facts.
5. Comments and statement order in the text are preserved.
6. Positions live in the `layout` block. Elements without a position are placed by automatic layout. Renaming an element updates its layout entry.
7. While the text has a syntax error, the canvas keeps the last good state and shows a banner.

### Text editor

- Syntax highlighting for the block layer, for clingo inside blocks, and for formulas.
- Inline diagnostics from the lint pass and from clingo, at the user's own line and column.
- Completion for block keywords, predicate names from the signature, port names, and gadget names.
- Selecting an element on the canvas highlights its facts in the text, and the reverse.
- A read-only "assembled program" view per check, with a copy button and the equivalent clingo command line.

### Results panel for a gadget

- **Relation table.** One column per port and per summary, one row per interface state. Columns can be hidden to project the relation. Rows can be filtered by clicking values.
- **Input and output view.** The user marks ports as inputs. The table then shows, for each input combination, the set of achievable states of the remaining ports. This is the direct view of statements like "out can be true iff some input is true".
- **Witness browser.** Clicking a row paints one witness on the canvas. Arrow keys step through further witnesses for that row.
- **Properties and contracts.** Each with status, run time, and a run button. A failed item expands to show the counterexample, with a button to paint it.
- **Contract diff.** Rows that are realisable but not allowed, and rows that are allowed but not realisable, shown side by side.
- **Explore.** Pin values on the canvas; possible and forced values appear as overlays. A "clear pins" button resets.

### Live checking

Edits trigger re-evaluation after a 300 ms pause. The relation table and all properties of the active gadget run automatically within a 2 second budget. Anything slower, and everything outside the active tab, is marked Stale and waits for an explicit run. A running job can always be cancelled.

### Review notes panel

Added in M19. The results region has a second tab, **Notes**, with a count of the threads that wait for the author. It shows what changed since the last hand-off (per block: new, changed or removed, and the status at the stamp and now), the threads (open first, those whose last word is the AI's marked "waiting for you"), with Reply, Resolve and Reopen, a form for a new note on the open block, on the line at the cursor or on the project, and the proof sketch with the blocks that implement each step. The project tree marks blocks with threads waiting for the author, and the editor shades note lines and marks the line an open highlight points at. **Hand off to the AI…** adds a round line by the author and the stamp, and copies (or downloads) the hand-off for the AI; the same dialog takes the AI's new version back as one undoable edit. Every action is a text change made through the editor. Added in M22: the app keeps the text of the last hand-off in the browser and shows a line diff of the current text against it; a note can be added on the selected lines (with an end line); and the canvas marks the elements of the lines open notes point at, which open the note when clicked. Added in M25: **Save for Claude Code** in the hand-off dialog saves the project file after the round line and the stamp, and **Load the new version…** (in the tab and the dialog) reads the AI's version from a file (section 10). The sketch shows each step's status, the worst among the current results of its implementing blocks, where a reduction counts by the tests on it (core's `stepStatuses`). The hand-off includes those statuses and the evidence of every failing check (`evidenceLines`). Notes on lines of a placed gadget or of the source instance mark their elements in the reduction viewer (`targetNoteMarkers`). **From a proof sketch…** on the start screen writes a project that holds only the sketch, its numbered steps found by `sketchSteps`, and opens the hand-off.

### First-run experience

The start screen offers an example gallery and a blank project. Each example opens as a complete project with a short guided tour: draw an edge, watch the relation change, break a property, fix it, run the end-to-end test.

### Help: user guide and AI reference

The app has a Help area with two tabs: a user guide for people, and a much more detailed AI reference for language models and coding agents. It opens from the toolbar, with F1, or by deep link. Both tabs are written in Markdown, ship inside the app, and work offline.

| Tab | Reader | Form | Content |
| --- | --- | --- | --- |
| User guide | Complexity theorists using the app | Several pages with a sidebar and full-text search | Getting started; a tutorial built on the example of section 11; concepts; how-to pages; the language reference in readable form; lint codes; keyboard shortcuts; FAQ |
| AI reference | Language models and coding agents that read, write or check projects | One self-contained page | The complete and exact specification of the language and its checks, as listed below |

The user guide's how-to pages cover: drawing a gadget, writing properties and contracts, composing gadgets and using stubs, writing a reduction and a test, writing witness maps, working with quantified problems, and sharing and including files. Every page is short, leads with an example, and links to the next step.

The AI reference has these parts, in this order:

1. **Purpose and workflow.** What the tool does, and the loop an agent should follow: write a `.gdg` file, run the CLI, read the JSON result, and revise.
2. **Grammar.** The block layer and the formula language in EBNF.
3. **Blocks.** For every block and sub-block: which facts it sees, what it must derive, and its constraints, such as "exactly one answer set".
4. **Names.** Sorts, injected facts, and reserved names.
5. **Program assembly.** The assembly order, with one fully assembled program for `or2`.
6. **Semantics.** Interface relations, contract modes, concrete and abstract composition, refinement, reductions, witness maps, quantified problems, and the meaning of each status.
7. **Evaluation.** The procedures of sections 4 to 7, and every limit with its default.
8. **Lint codes.** For each code, a minimal failing example and its fix.
9. **CLI.** Usage, exit codes, and the JSON output schema.
10. **Complete examples.** The projects of sections 7 and 11, including witness maps.
11. **Patterns and pitfalls.** The palette pattern, observables relative to reference ports, fragment encodings for global constraints, summaries and combine rules for costs, symmetry breaking in test generators, avoiding grounding blow-up, and common mistakes with their symptoms.
12. **Version stamp.** The app version, the format version, and the bundled clingo version.

Rules for the AI reference:

- It uses no images, and every code block carries a language tag.
- It stays below 25,000 words, so that it fits in a model's context together with a project.
- The tab has buttons to copy the whole page, to download it, and to copy it together with the current project text for pasting into a chat with a model.
- The build also publishes it as a raw file, `ai-reference.md`, at the app's root. A file `llms.txt` at the same root links to it and to the guide pages, also published raw.

**Context-sensitive help.** Each diagnostic links to its lint-code entry in the guide. Each results panel has a help icon that opens the matching how-to page. Hovering a block keyword in the editor shows a one-paragraph summary taken from the same Markdown sources.

**Keeping the documentation true.**

- The sub-block table, reserved names, lint codes, default limits and CLI JSON schema are generated at build time from the definitions in `core`. Generated sections are marked as such and must never be edited by hand.
- Every code block tagged `gdg` in either document must parse and pass lint. A code block tagged `gdg check` is also run through the CLI, and its expected statuses are written in a comment at the end of the block.
- These documentation tests run in CI, which fails if the documents drift from the implementation.

**Deep links.** The URL fragment holds `key=value` pairs separated by `&`. The key `p` carries a shared project (section 10), and the key `help` opens a help page, for example `#help=guide/compose`. Both can appear in one link.

## 9. Architecture

The code is a small monorepo in which all semantics live in a DOM-free core library, the solver sits behind one interface, and the UI is a thin client of both. The same core runs in the browser, in Node tests, and in a command-line checker.

### Packages

| Package | Responsibility | Depends on |
| --- | --- | --- |
| `core` | Parsers, project model, lint, program assembly with source maps, flattening and expansion, formula evaluation, quantified solving, check definitions and fingerprints | Nothing but the engine interface |
| `engine` | Clingo wrapper, instance pool, timeouts and cancellation, result cache | `clingo-wasm` |
| `ui` | Workbench, canvases, editor, panels, persistence, sharing | `core`, `engine` |
| `cli` | `gadgetlab check project.gdg [--only <name>] [--json]`; non-zero exit on any Refuted or Unknown | `core`, `engine` |
| `examples` | Example projects, also used as golden tests | none |

### Solver

The solver is clingo compiled to WebAssembly through the [clingo-wasm](https://github.com/domoritz/clingo-wasm) package. Its [version 0.6.0 README](https://cdn.jsdelivr.net/npm/clingo-wasm@0.6.0/README.md) states the facts this design relies on:

- It bundles Clingo 5.8.1 and is an ES module that works in browsers and in Node.
- Solving runs in a worker, all calls are asynchronous, and a long solve is aborted with `clingo.restart()`.
- Models can be streamed as they are found.
- Clingo's own multi-threading needs `SharedArrayBuffer`, which browsers allow only on cross-origin isolated pages. Otherwise a single-threaded build is used.
- With Vite, the config needs `worker: { format: "es" }`. The wasm file can be self-hosted by passing its URL to `clingo.init`.

Consequences for this project:

- Plan for the single-threaded build. GitHub Pages does not let a site set the isolation headers.
- Self-host the wasm file from the app's own origin, so the app works offline and does not depend on a CDN.
- Get parallelism from several independent engine instances, not from clingo threads. Whether the package can be instantiated more than once per page is the first technical spike (milestone 0). The fallback is to load it inside workers that the app creates itself.
- Pin the package version and record the bundled clingo version in every exported check.

### Engine interface

```ts
interface SolveRequest {
  program: string;                       // assembled clingo text
  consts?: Record<string, number>;       // passed as -c name=value
  models?: number;                       // 0 = all
  project?: boolean;                     // --project on the #show atoms
  enumMode?: 'auto' | 'brave' | 'cautious';
  randomise?: { seed: number };
  timeoutMs?: number;
}

interface SolveResult {
  status: 'sat' | 'unsat' | 'unknown' | 'error';
  models: GroundAtom[][];
  exhausted: boolean;                    // enumeration ran to completion
  diagnostics: Diagnostic[];             // mapped through the source map by core
  stats: { groundMs: number; solveMs: number; atoms: number; rules: number };
}

interface AspEngine {
  solve(req: SolveRequest, signal?: AbortSignal): Promise<SolveResult>;
  readonly version: string;              // package and clingo version
}
```

`core` receives an `AspEngine` by injection and never imports clingo. Tests use the real engine in Node and a scripted fake where speed matters.

### Check scheduler

- **Jobs.** Every check is a job with a fingerprint: a hash of the assembled programs, options, and engine version.
- **Cache.** Results are stored by fingerprint in memory and in IndexedDB. An unchanged check is never re-run.
- **Dependencies.** The project model is a dependency graph. Editing an object marks dependent results Stale by fingerprint mismatch, not by guesswork.
- **Priorities.** Interactive jobs for the active tab run first, then explicit runs, then background work.
- **Cancellation.** Cancelling or timing out a job restarts its engine instance.
- **Batching.** Tests and parameter sweeps fan out over the instance pool and stream results into the UI.

### Default limits

All limits are user settings. These are the shipped defaults, to be revisited once milestone 0 has measured per-call overhead.

| Limit | Default |
| --- | --- |
| Time budget for automatic checks after an edit | 2 s for the active tab |
| Timeout for an explicitly started check | 60 s |
| Timeout per solver call inside a test | 10 s |
| Rows in a cached relation table | 100,000 |
| Solver calls per property | 5,000 |
| Solver calls per quantified decision | 20,000 |
| Facts from alias expansion in a backward map | 200,000 |
| Solver calls per synthesis (M17) | 50,000 |
| Candidates guessed per synthesis (M17) | 5,000 |
| Engine instances | Hardware threads minus one, at least 1 and at most 4 |

Fingerprints are SHA-256 hashes computed with the Web Crypto API, which is also available in Node.

### Technology choices

| Concern | Choice | Reason |
| --- | --- | --- |
| Language and build | TypeScript in strict mode, Vite, pnpm workspaces | Static output, fast builds, good worker support |
| UI framework | React with a small store (Zustand or similar) | Widely known by coding agents; large ecosystem |
| Text editor | CodeMirror 6 with a custom grammar | Nested languages, diagnostics, completion |
| Canvas | Own SVG layer shared by both canvases | Full control over hyperedges, ports, overlays, and text sync |
| Automatic layout | elkjs in a worker | Layered and force layouts without a server |
| Tests | Vitest for `core`, Playwright for the UI | Core logic is testable without a browser |

Versions should be pinned to the current stable releases at project start. The UI framework and store are replaceable; the package boundaries are not.

### Reproducibility and safety

- Every check exports as a `.lp` file plus the exact clingo command line and expected outcome.
- Project files contain no executable content other than clingo programs and their embedded Lua, which run inside WebAssembly in a worker. Opening a shared project never evaluates JavaScript from the file.
- Colours and labels from `view` blocks are validated before they reach the DOM.

## 10. Persistence, sharing and deployment

A project is always one human-readable text file, so it can live in a git repository, be attached to a paper, or be pasted into an email. The app adds convenience around that file but never a second source of truth.

### Saving and loading

- **Autosave.** Every project is saved to IndexedDB on each edit, with a list of recent projects on the start screen.
- **Files.** Open and save `.gdg` files. Where the browser supports the File System Access API, saving writes back to the opened file; elsewhere it downloads.
- **Import and export.** Export a single gadget, instance or problem as a fragment file, and import fragments into another project. Name clashes are resolved in a dialog.
- **Check export.** Export any check as `.lp` with its command line (section 9).
- **Review notes** (added in M19). The notes of section 3 travel with the file; the hand-off of section 8 is Markdown text for a chat with a model, and `gadgetlab notes` lists, prints and stamps the same from the command line.
- **Review with Claude Code** (added in M25). The hand-off can save the file instead (a download where the browser cannot write files), and the app loads the AI's version from a file, or from a dropped file named like the open project, as one undoable edit. Core's `compareVersions` refuses a text that is not a project and, unless confirmed, a version with fewer rounds, and lists the history a new version drops. `gadgetlab take` takes the author's hand-off from the downloads folder with the same check and prints the author's changes as a line diff; `gadgetlab init` prepares a folder for Claude Code with a `CLAUDE.md` section and the skill `/gdg-review`; `gadgetlab notes --round` alone adds the AI's round line. The guide page "Working with Claude Code" describes the workflow.
- **Write-ups in LaTeX** (added in M18). A gadget or instance exports as a TikZ figure (its layout positions, or in the app the canvas's automatic layout; the view's shapes, links and attributes; ports double-outlined; a painted witness as fills, rings and bold links), a relation as a LaTeX `tabular`, and the current results as a summary of checked lemmas, whose wording keeps "checked exhaustively" and "tested on n instances" apart. The app exports the open block and the summary; `gadgetlab tex` writes the whole write-up with a document that inputs it.
- **Result cache.** Stored separately in IndexedDB by fingerprint. It is never part of the project file. Since M24 the CLI keeps one on disk too (`~/.cache/gadgetlab`, per version of the checker's code; `--no-cache`), and the app keeps synthesis results with the check results.

### Sharing

- **Link with embedded project.** The project text is deflate-compressed with the browser's CompressionStream, base64url-encoded, and placed in the URL fragment as `#p=<data>`. The app warns above 8,000 characters and refuses above 100,000. This suits small and medium projects and needs no server.
- **Link to a hosted file.** The query parameter `?src=<url>` names a file to load, for example a raw file in a public GitHub repository. The app fetches it client-side.
- **Library.** A project can include a read-only library file by URL. This is how a group shares problem definitions and standard gadgets. Includes are resolved once and cached; the lock state is shown in the UI.
- **Standard library** (added in M15). The app and the CLI bundle a library of classic problems, included as `std:<name>`: each with an encoding, observe rules, a view, at least four known answers, a reference and a test on the problem, and, for the usual targets, standard gadgets with properties. Each library file is a golden test. The app's library browser lists them by area with a search and adds the `include` line.

### Running locally and hosting

The build is one folder of static files. The same folder runs unchanged on GitHub Pages, on any other static host, and from a web server on your own computer.

- **No server assumptions.** Vite's `base` is `./`, so every asset, the wasm file, the workers and the help files load by relative path. The app has no path-based routing: all its state lives in the query string and the fragment. It therefore needs no rewrite rules, no special headers, and works in any subdirectory.
- **Run from source.** `pnpm install`, then `pnpm dev` for development with hot reload, or `pnpm serve` to build and serve the production version at `http://localhost:4173`.
- **Run without building.** Every GitHub release attaches `gadgetlab-<version>.zip` holding the built site. Unzip it and serve the folder with any static server, for example `python3 -m http.server 8000` or `npx serve`. The README gives both commands.
- **Not from the file system.** Browsers block workers and WebAssembly on `file://` URLs, so opening `index.html` directly cannot work. A small inline script detects this and shows a page with the one-line command to serve the folder instead.
- **GitHub Pages.** A workflow builds, runs all tests and the example checks, and publishes to Pages on every push to the main branch. A second workflow builds the release archive when a version tag is pushed. The README explains how to host your own copy: fork the repository and enable Pages with GitHub Actions as the source.
- **Offline use.** The wasm file is served from the same origin. A service worker caches the app shell, the wasm file and the help pages; browsers allow it on `https` and on `localhost`.
- **Privacy.** No analytics, no accounts, and no network calls other than the optional link and library loads above.

## 11. Worked example: 3-SAT to 3-colouring

This complete project exercises every layer: two problems, concrete gadgets, properties, a composite, a reduction, and a bounded test. It should ship as the first gallery example and as the first golden test.

I ran the ASP below against native clingo 5.8.3, simulating the tool's assembly and flattening by hand. All three properties hold, the abstract and concrete relations of `clause3` agree, and 400 random small instances showed no mismatch. The witness maps of section 6 passed on every witness tried. The golden file contains those four witness-map blocks inside `sat3_to_col3`; they are left out below only to avoid repetition.

```
gadgetlab 1

problem sat3 {
  sorts    { sign = {pos, neg}. }
  instance { var(elem). clause(elem). lit(elem, int, elem, sign). }   % lit(C, I, X, S)
  witness  { true(elem). }
  encoding {
    { true(X) } :- var(X).
    ok(C) :- lit(C,_,X,pos), true(X).
    ok(C) :- lit(C,_,X,neg), not true(X).
    :- clause(C), not ok(C).
  }
}

problem col3 {
  sorts    { color = {r, g, b}. }
  instance { node(elem). edge(elem, elem). }
  witness  { col(elem, color). }
  encoding {
    1 { col(N,C) : color(C) } 1 :- node(N).
    :- edge(X,Y), col(X,C), col(Y,C).
  }
  observe {
    % state of a port, relative to the palette ports t, f, base
    state(P,tt) :- port(P), col(P,C), col(t,C).
    state(P,ff) :- port(P), col(P,C), col(f,C).
    state(P,bb) :- port(P), col(P,C), col(base,C).
  }
  view {
    vertex node(X)   shape circle.
    link   edge(X,Y) undirected.
    paint  col(X,C)  fill C palette { r: red. g: green. b: blue. }.
  }
}

gadget palette : col3 {
  ports { t. f. base. }
  facts { node(t;f;base). edge(t,f). edge(f,base). edge(t,base). }
}

gadget varg : col3 {
  ports { pos. neg. t. f. base. }
  facts {
    node(pos;neg;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(pos,neg). edge(pos,base). edge(neg,base).
  }
}

property varg_bool on varg {
  forall A, B in {tt, ff, bb}:
    sat(state(pos,A), state(neg,B)) <-> ((A = tt & B = ff) | (A = ff & B = tt)).
}

gadget or2 : col3 {
  ports { a. b. out. t. f. base. }
  facts {
    node(a;b;out;x;y;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(a,x). edge(b,y). edge(x,y). edge(x,out). edge(y,out).
  }
}

property or2_iff on or2 {
  forall A, B in {tt, ff}:
    sat(state(a,A), state(b,B), state(out,tt)) <-> (A = tt | B = tt).
}

gadget clause3 : col3 composite {
  ports { in(1). in(2). in(3). t. f. base. }
  parts {
    place(or2, o1). place(or2, o2).
    glue((o1,out), (o2,a)).
    expose((o1,a), in(1)). expose((o1,b), in(2)). expose((o2,b), in(3)).
    expose((O,K), K) :- O = (o1;o2), K = (t;f;base).
  }
  facts {
    edge(t,f). edge(f,base). edge(t,base).
    edge(at(o2,out), f). edge(at(o2,out), base).
  }
}

property clause3_iff on clause3 {
  forall A, B, C in {tt, ff}:
    sat(state(in(1),A), state(in(2),B), state(in(3),C)) <-> (A = tt | B = tt | C = tt).
}

reduction sat3_to_col3 : sat3 -> col3 {
  rules {
    place(palette, pal).
    place(varg, v(X))    :- var(X).
    place(clause3, c(C)) :- clause(C).
    glue((v(X),S), (c(C),in(I))) :- lit(C,I,X,S).
    glue((G,K), (pal,K)) :- place(_,G), G != pal, K = (t;f;base).
  }
}

test small on sat3_to_col3 {
  instances {
    #const n = 3.  #const m = 3.
    var(x(1..n)).  clause(c(1..m)).
    1 { lit(C,I,X,S) : var(X), sign(S) } 1 :- clause(C), I = 1..3.
  }
  sample 2000 seed 1.
  expect equivalent.
  mode both.
}
```

### What the example teaches

- **Shared structure by gluing.** Every fragment repeats the palette triangle. Duplicate facts vanish when the palette ports are glued, and each fragment's states are well defined on its own.
- **Observables as an abstraction.** `state` reports colours relative to the palette, which removes the colour symmetry from every relation table.
- **A gadget that is not quite what it seems.** The relation table shows that `or2` is not a functional OR. With exactly one true input the output may be true or false; with two it is forced true. So an exact functional-OR contract fails, with a clear diff, while the weaker property `or2_iff` holds.
- **Refinement catching a modelling slip.** If the composite's `facts` block omits the palette triangle, the implicit `self` child has no well-defined states and the abstract relation becomes empty. The refinement check reports the mismatch at once.

### Further gallery examples

Each should exercise a feature the first example does not:

- 3-SAT to Vertex Cover: a budget, a cost summary, a fragment encoding, combine rules, and an `accept` block.
- Partition to two-machine scheduling: numeric parameters, `param/3` in the reduction, and the fact table as the main editor.
- 3-SAT to Hamiltonian Cycle: a non-local target, hand-written observe rules over a witness with two `elem` arguments.
- For-all-exists 3-CNF to 2-colouring extension (section 7): quantified blocks, the quantified solver, and an included library file.

## 12. Milestones for the build

The build runs in nine milestones, each ending in a deployed, working app and a set of acceptance checks that Claude Code can run itself. The order puts all semantics into the tested core before any canvas work starts.

| # | Milestone | Delivers | Acceptance |
| --- | --- | --- | --- |
| 0 | Scaffold and solver spike | Monorepo, CI, GitHub Pages deploy, self-hosted wasm, engine wrapper with timeout and cancel, instance pool | A deployed ASP playground solves a program, cancels a long solve, and runs four solves concurrently. The same engine tests pass in Node. Per-call overhead is measured and recorded. `pnpm serve` runs the build locally, and the same build works when served from a subdirectory. |
| 1 | Core language | Block parser with includes, project model, lint, program assembly with source maps, interface relation for concrete gadgets, CLI | The CLI prints the relation of `or2` from the worked example with 21 rows. A clingo error inside a block is reported at the correct line of the project file. |
| 2 | Properties and contracts | Formula parser and evaluator, contracts with diff, parameter sweeps, statuses, fingerprints, check export | `varg_bool` and `or2_iff` are Verified through the CLI. A functional-OR exact contract on `or2` is Refuted with the expected two-row diff, under the assumption used in section 4. An exported check reproduces with native clingo. |
| 3 | Workbench, text first | Project tree, Help area with first guide pages, text editor with highlighting and diagnostics, relation table, property list, console, autosave, file open and save | Editing the text of `or2` updates the relation table within one second. Diagnostics appear inline. Reloading the page restores the project. |
| 4 | Canvas for concrete objects | Graph canvas driven by the view, all editing interactions, text synchronisation rules, witness overlay, explore mode, fact table | `or2` can be built from an empty gadget by drawing only. A canvas edit preserves comments and statement order. Undo and redo work across canvas and text. Covered by browser tests. |
| 5 | Composition | Parts, flattening, abstract evaluation, refinement check, stubs and `implement`, composite canvas, nested navigation | `clause3_iff` is Verified in both modes, with 25 rows on each side. Removing the palette triangle from the composite's facts produces a refinement failure. The stub workflow of section 5 runs end to end. |
| 6 | Reductions and tests | Expansion, test runner over the pool, results table and size plot, reduction viewer, save counterexample as instance, witness maps at both levels | The worked example's test passes in mode `both`. Deleting one edge of `or2` yields a counterexample that opens in the viewer and saves as an instance. The four witness-map blocks of section 6 pass. Swapping tt and ff in the forward abstract map yields a "forward map not extendable" failure. |
| 7 | Quantified problems | Quantified blocks, quantified solver with the shortcut, `qsat` | `qdnf2` is decided correctly on a hand-checked instance set. The `qcnf2_to_colext2` gallery example passes its test in concrete mode. Budget overruns yield Unknown. |
| 8 | Sharing, gallery, documentation | Share links, include management in the app, gallery with guided tours, completed user guide and AI reference, llms.txt, release archive, offline support, accessibility and performance pass | Each gallery example opens from a link and passes all its checks in the browser and in CI. Both help tabs cover every block, reserved name and lint code, and all documentation tests pass. The release archive, unzipped and served with `python3 -m http.server`, runs every gallery example. A fresh model given only `ai-reference.md` writes a gadget and property for a problem it has not seen, and the CLI accepts it. |

### Working rules for the coding agent

1. Keep semantics out of the UI. If a behaviour matters for correctness, it lives in `core` and has a unit test.
2. Treat the example projects as golden tests. Expected relation tables and statuses are checked in.
3. Build `core` test-first, with the real solver in Node.
4. Do not change the language surface defined in sections 3 to 7 without asking. Report ambiguities in this spec instead of resolving them silently.
5. Every milestone ends with a deploy and a short written note of what was built, what was deferred, and any deviation from this spec. It also updates the user guide and the AI reference for every feature it adds; the Help area exists from milestone 3 onwards.

### Repository setup

- **Repository.** Name `gadgetlab`, MIT `LICENSE` covering code and examples, and a `README.md` with a link to the deployed app.
- **This spec.** Exported as Markdown to `docs/SPEC.md`. It is the source of truth. A root `CLAUDE.md` points to it and repeats the working rules and commands.
- **Layout.** `packages/core`, `packages/engine`, `packages/ui`, `packages/cli`, `examples/`, `help/` (sources of the user guide and the AI reference), `docs/` (this spec).
- **Examples.** One `.gdg` file per gallery example, each with a golden file `<name>.expected.json` holding relation tables, check statuses and test summaries.
- **Commands.** `pnpm install`, `pnpm dev`, `pnpm test`, `pnpm build`, `pnpm e2e`, `pnpm serve`, and `pnpm cli check examples/<name>.gdg`.
- **Toolchain.** The current Node LTS release, recorded in `package.json` under `engines`. Dependency versions pinned in the lockfile.
- **Continuous integration.** On every push: lint, type check, unit tests, the CLI over all examples, build, and browser tests. On the main branch: deploy to GitHub Pages.

### First session

Start Claude Code in an empty repository with this spec at `docs/SPEC.md` and the instruction: read the whole spec, do milestone 0 only, then stop and report. Each later milestone is one session with the same pattern, starting from the previous milestone's note.

## 13. Risks, decisions and later extensions

The main risks are solver cost on numeric and quantified inputs, and the canvas-to-text synchronisation; none of them blocks the design, and each has a mitigation built into the plan.

| Risk | Why it matters | Mitigation |
| --- | --- | --- |
| Grounding blow-up with numbers | Time-indexed and sum-based encodings ground in proportion to the numeric ranges | Show grounding size after every solve; warn at thresholds; use gadget parameters to test scaled-down values; per-call timeouts |
| Large interface relations | A relation can be exponential in the number of ports | Row limit with fallback to per-query solver calls; projection onto selected ports; observables that abstract away symmetry |
| Compositionality for non-local problems | Abstract composition is unsound if the interface atoms miss an interaction | Refinement check per composite; `both` mode in tests; documentation with Vertex Cover and Hamiltonian Cycle as worked cases |
| Canvas and text synchronisation | The most intricate UI logic; errors here corrupt user files | The seven fixed rules of section 8; round-trip property tests; canvas never writes outside `facts`, `parts`, `ports` and `layout` |
| Solver dependency | The wasm package is a small community project | Pin the version; self-host the wasm; keep all access behind the engine interface |
| Per-call overhead in the browser | Properties and tests issue thousands of small solves | Table lookups for interface-only queries; result cache; instance pool; measure in milestone 0 and set default limits from the measurement |
| Quantified solving cost | Nested enumeration is exponential in the outer block | Shortcut for deterministic checks; native disjunctive encodings as an alternative; refinement loop as a later optimisation; Unknown status on budget overrun |
| Bounded tests read as proofs | A green test could be over-interpreted | Status wording always states the number of instances; no tick mark without the word "tested" |

### Decisions on the former open questions

| Question | Decision | Where it is specified |
| --- | --- | --- |
| Name and file extension | GadgetLab, with project files ending in `.gdg` | Sections 3 and 10 |
| Licence | MIT, for the tool and for the example library | Section 12, repository setup |
| Lua scripting inside clingo blocks | Allowed | Section 3, Lua scripting |
| Second-level gallery example | For-all-exists 3-CNF reduced to 2-colouring extension | Section 7, gallery example |
| Witness maps | Part of v1 | Section 6, witness maps; milestone 6 |
| Order of work after v1 | None fixed | List below |

### Later extensions

These are deliberately left out of v1 and are listed in no particular order. The v1 design must not block any of them.

- Parametric gadget families as first-class objects, with properties checked for a range of sizes.
- Checking that an image's parameter is a function of the source's parameter alone, beyond `depends` on a parameter predicate (milestone 16 checks only the bound).
- Gap and optimisation properties, for inapproximability reductions.
- Counting properties and parsimonious reductions. (Milestone 13 added `count(...)` in properties and `expect parsimonious` in tests; counting up to a factor and counting at the abstract level remain open.)
- Sound-only and complete-only contracts in abstract composition, with the direction of approximation tracked through nesting.
- A counterexample-guided refinement loop for two-level quantified solving.
- Abstract test mode and witness maps for quantified problems.
- Sharing gadgets between problems with compatible signatures, so that a gadget library need not be repeated per problem.
- Further renderers, such as a Gantt chart for schedules. (Milestone 15 added the formula view for CNF.)
- Explanations for unrealisable interface states from clingo's unsatisfiable cores, over rules as well as facts (milestone 20 explains by minimal sets of facts).
- Coverage of relation rows at the concrete level (milestone 20 covers rows at the abstract level and rules at both).
- Synthesis of composites (placements and glue of existing gadgets), and multi-shot solving to keep one search program alive across its iterations (milestone 17 synthesises concrete gadgets only).
- Export of proof obligations and a human-readable write-up of a verified design. (Milestone 18 added TikZ figures, LaTeX tables and a summary of checked lemmas; proof obligations remain open.)
