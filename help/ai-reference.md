# GadgetLab AI reference

This page is the complete reference of the GadgetLab project language and its checks, written
for language models and coding agents. It is self-contained: together with a project file it is
all you need to read, write and check GadgetLab projects.

## 1. Purpose and workflow

GadgetLab designs reduction gadgets, checks their local correctness exhaustively with the ASP
solver clingo, and composes them into reductions. A project is one plain-text `.gdg` file.

The loop for an agent:

1. Write or edit a `.gdg` file.
2. Run `gadgetlab check project.gdg --json` (in the repository: `pnpm cli check project.gdg --json`).
3. Read the JSON result (section 9). Exit code 0 means no error diagnostic and no failing check.
4. Fix diagnostics first: lint errors block the checks of the block and of what depends on it.
   Then read `status` per object. For a `refuted` property, read `bindings[].counterexample`;
   for a refuted contract or `implement`, read `contract.diff`; for a refuted composite, read
   `refinement`; for a refuted test, read `test.rows[].failures` (each row holds the source
   instance in `facts`).
5. While working on gadgets, add `--no-tests`: a test can take a minute.
6. Revise and repeat. Use `--only <name>` to check one object and what it depends on.

When a human author reviews the project with you, the file carries **review notes**: comments
that start with `%@` (part 2, "Review notes"). Follow the protocol there, and use
`gadgetlab notes <file> --json` to find the threads that wait for you. Working as an agent in
the author's folder (M25), start a round with `gadgetlab take <file>` (it takes the author's
hand-off from the downloads folder and prints what the author changed), edit the file in place,
and end it with `gadgetlab notes <file> --round "<summary>"`.

Status words are exact: **Verified** means exhaustively checked for this finite object relative
to the encoding and the solver. It never means "tested". **Tested (n instances)** means no
counterexample among n instances: evidence, never proof.

## 2. Grammar

### Block layer

```ebnf
file        = version { include } { block } ;
version     = "gadgetlab" int ;                       (* first line; only 1 is supported *)
include     = "include" string "." ;                  (* https URL, relative path, or "std:<name>" *)
block       = problem | instance | gadget | contract | property | implement | reduction | test | synthesis | generator ;
generator   = "generator" name "{" subblock "}" ;                  (* M21; one sub-block, instances *)
synthesis   = "synthesis" name ":" name "{" { subblock | sstmt } "}" ;   (* M17; sub-blocks ports, fixed *)
sstmt       = ( "inner" int [ ".." int ] | "use" name { "," name } | "ints" int ".." int
              | "facts" int | ( "minimise" | "minimize" ) measure [ "," measure ] ) "." ;
measure     = "elements" | "facts" ;

problem     = "problem" name "{" { subblock | "parameter" name "." } "}" ;   (* parameter: M16 *)
instance    = "instance" name ":" name "{" { subblock | known } "}" ;
known       = "expect" ( "yes" | "no" | "count" int ) "." ;        (* each at most once (M14) *)
gadget      = "gadget" name ":" name [ "composite" | "stub" ] "{" { subblock | modestmt } "}" ;
contract    = "contract" name "on" name ( "exact" | "sound" | "complete" ) "{" { subblock } "}" ;
property    = "property" name "on" name [ "for" sweep { "," sweep } ] "{" [ subblock ] formula "." "}" ;
sweep       = name "in" domain ;
implement   = "implement" name "by" name [ "with" rename { "," rename } ] "." ;
rename      = term "->" term ;
reduction   = "reduction" name ":" name "->" name "{" { subblock | depends | claim } "}" ;
claim       = ( "parameter" | "size" [ "facts" | "elements" ] ) "<=" bound "." ;   (* M16 *)
bound       = bterm { ( "+" | "-" ) bterm } ;  bterm = bpow { ( "*" | "/" ) bpow } ;
bpow        = batom [ "^" bpow ] ;  batom = int | "k" | "n" | "(" bound ")" | "-" batom ;
depends     = "depends" name { "," name } "on" ( name { "," name } | "nothing" ) "." ;
test        = "test" name "on" name "{" { subblock | instfrom | option } "}" ;   (* on a reduction or a problem *)
instfrom    = "instances" "from" ( name { "," name }                 (* instance blocks *)
                               | ( name | "std:" name ) [ "with" const { "," const } ] ) "." ;   (* a generator, M21 *)
const       = name "=" [ "-" ] int ;
option      = ( "limit" int | "sample" int "seed" int | "timeout" int
              | "expect" expectval { "," expectval }
              | "mode" ( "concrete" | "abstract" | "both" ) | "witnesses" ( int | "all" )
              | "balance" | "up" "to" "renaming" ) "." ;                (* balance, up to renaming: M21 *)
expectval   = "equivalent" | "yes_to_yes" | "no_to_no" | "parsimonious" | "levin" | "pls" ;
modestmt    = "mode" ( "both" | "abstract" | "concrete" ) "." ;   (* composites only *)
subblock    = subname "{" body "}" ;
subname     = identifier | "forward" "concrete" | "forward" "abstract"
            | "backward" "concrete" | "backward" "abstract" ;
name        = /[a-z][A-Za-z0-9_]*/ ;
```

A `body` is matched by braces, skipping clingo strings, comments (`% …` and `%* … *%`) and
`#script … #end.` sections. Comments are allowed everywhere.

### Declarations

```ebnf
sorts-body    = { name "=" "{" term { "," term } "}" "." } ;
signature     = { name "(" sort { "," sort } ")" "." } ;   (* sort: elem | int | a declared sort *)
params-body   = { name "=" int "." } ;
ports-body    = { term "." } ;                             (* ground terms, no strings *)
table-body    = { ( atom { atom } | "empty" ) "." } ;      (* ground state/2 and summary/2 atoms *)
view-body     = { viewline "." } ;
viewline      = "formula" vatom vatom vatom { vatom } value value   (* clause, literal, variables, signs (M15) *)
              | "grid" vatom                                       (* cell, row, column (M16) *)
              | "vertex" vatom [ "shape" shape ]
              | "link" vatom [ "undirected" | "directed" | "from" Var "to" Var ] [ "label" label ]
              | "attr" vatom [ "label" label ]
              | "paint" vatom ( "fill" Var [ "palette" "{" { term ":" colour "." } "}" ]
                              | "ring" | "bold" ) ;
vatom         = name "(" Var { "," Var } ")" ;             (* a predicate of the signature *)
label         = "(" Var { "," Var } ")" | ( string | Var ) { string | Var } ;
shape         = "circle" | "square" | "diamond" | "triangle" | "hexagon" ;
colour        = "red" | "green" | "blue" | "yellow" | "orange" | "purple" | "pink" | "cyan"
              | "teal" | "brown" | "grey" | "black" | "white" | /#[0-9a-f]{3}/ | /#[0-9a-f]{6}/ ;
layout-body   = { "pos" "(" term "," int "," int ")" "." } ;
```

### Formulas

```ebnf
formula  = ( "forall" | "exists" ) Var { "," Var } "in" domain ":" formula
         | formula ( "<->" | "->" | "|" | "&" ) formula
         | "!" formula
         | "(" formula ")"
         | ( "sat" | "forced" | "qsat" ) "(" [ literal { "," literal } ] ")"
         | term ( "=" | "!=" | "<" | "<=" | ">" | ">=" ) term ;
domain   = "{" term { "," term } "}" | term ".." term | sortname ;
term     = constant | int | Var | name "(" term { "," term } ")" | "(" term { "," term } ")"
         | term ( "+" | "-" | "*" ) term
         | "count" "(" [ literal { "," literal } ] ")" ;   (* in formulas, not in domains or literals *)
```

Precedence from tightest: `!`, `&`, `|`, `->` (right-associative), `<->`, quantifiers. A
quantifier's body extends as far as possible. Literals are clingo body literals, split at
top-level commas. `count(literals)` is the number of solutions of the gadget (its answer sets
projected onto the witness signature and the interface atoms) that satisfy the literals; it is
an integer, so it can be compared and computed with, as in `count(state(a,A)) <= 1`.

### Review notes

Added in M19. Review notes carry the review loop between a human author, who proves a reduction
on paper, and an AI, which builds and revises the project. They are clingo comments, so no
check reads them. A note line inside a block body is left out of every assembled program, so
notes change no fingerprint and no result goes stale.

```ebnf
note-line    = ws "%@" ( " " header | continuation | "" ) ;   (* whole lines only; ws = indentation *)
continuation = ( "  " | tab ) { char } ;          (* continues the text of the header above *)
header       = "round" int "(" author ")" ":" text
             | "sketch" step ":" text
             | "implements" step { "," step }
             | kind id "(" author [ "," status ] ")" [ "[" step { "," step } "]" ] ":" text
             | "reply" id "(" author ")" ":" text
             | "end" id                                    (* M22: closes the range of a note *)
             | "checked" int ":" { name "=" status-word ":" hex } ;
kind         = "question" | "note" | "highlight" | "change" | "todo" ;
author       = "ai" | "human" ;
status       = "open" | "resolved" ;
id           = "#" ( letter | digit | "_" | "-" ) { letter | digit | "_" | "-" } ;
step         = "S" digit { letter | digit | "." } ;  (* S1, S2a, S3.1 *)
```

- A continuation line is `%@` and at least two spaces. Lines join with a space. `%@` alone is
  an empty line of the text, which starts a paragraph.
- `question`, `change` and `todo` are `open` unless a status is given. `note` and `highlight`
  have no status unless one is given.
- **Attachment.** A thread or `implements` line directly above a block belongs to that block:
  only note lines may stand between them, and no empty line. A thread inside a block body
  belongs to the block and points at the next line that is neither blank nor a comment (its
  `anchorLine`); with a later `%@ end #<id>` in the same block it points at every line up to the
  last one before the end line (`anchorEnd`, M22). A thread followed by an empty line, or after the last block, is about the
  project. `round`, `sketch` and `checked` lines are always about the project and go at the top,
  after the version line and the includes: rounds (oldest first), the stamp, then the sketch.
- Ids are unique in the file. The convention is a letter for the kind and a number: `q1`, `c1`,
  `t1`, `n1`, `h1`. A `reply` names an existing id. Steps in `[…]` and after `implements` must
  be sketch steps when the file has a sketch.
- The revision is the highest round number. The `checked` stamp lists every block of the file
  with its status (`none` without a current result) and an 8-digit hex hash of its text without
  note lines. The author's hand-off writes it, and the app compares it with the next version.
- Malformed note lines are warnings, L20, and block nothing.

A complete thread with a reply, above the block it is about, and a highlight inside a block:

```gdg
%@ implements S1
%@ question #q1 (ai, open) [S1]: Should the palette be shared by every gadget?
%@ reply #q1 (human): Yes: one palette for the whole image.
gadget palette2 : col3 {
  ports { t. f. base. }
  facts {
    node(t; f; base).
    %@ highlight #h1 (ai): The triangle that forces three distinct colours.
    edge(t,f). edge(f,base). edge(t,base).
  }
}
```

**The protocol.** This text is the start of every hand-off the author's app writes:

<!-- generated:notes-protocol -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
```text
You are the AI in a review loop with the human author of a GadgetLab project.
The author proves things on paper; you turn the argument into a checked project, and
you talk with the author through notes in the file. Notes are clingo comments that
start with `%@`; no check reads them.

Each round:

1. Read the whole file: the sketch (`%@ sketch S<n>: ...`), the rounds, every thread.
   A file with a sketch and no blocks yet asks for the first version: build the
   project from the sketch (AI reference, part 2, "Round 1").
2. Answer every open thread whose last word is the human's: add a reply,
   `%@ reply #<id> (ai): ...`. If you made the change asked for, also set the
   thread's status to resolved: `(human, resolved)`. Leave a thread open when
   you need the author's decision, and say what you need.
3. Never delete a thread, a reply, a sketch step or a round; never change the
   text of the human's notes. Resolved threads stay as the history.
4. Revise the project: blocks, properties, contracts, tests. Keep every block
   that implements a sketch step marked with `%@ implements S<n>` just above it.
5. Raise your own points as new notes with fresh ids (questions `q`, changes
   `c`, todos `t`, notes `n`, highlights `h`, numbered on from the highest
   id in the file): put a note directly above the block it is about, or inside
   the block just above the line it points at; to point at several lines, close
   the range with `%@ end #<id>` after its last line. Use `highlight` to point the
   author at a line worth reading, `question` for what only the author can
   decide, `todo` for work left, `note` for anything else.
6. Run `gadgetlab check <file>.gdg --json` and fix what fails, or explain in a
   note why it fails (a refuted property can be the point: say so).
7. Add one round line after the last one:
   `%@ round <revision+1> (ai): <what changed, which threads you answered>`.
   Leave the `%@ checked` stamp exactly as it is: it records what the author
   handed to you, and the author's app compares it with your version to show
   what you changed.
8. Return the whole file.
```
<!-- /generated -->

**Round 1.** When the author gives you a proof sketch and no file yet, or a file that holds only
the sketch (the app's **From a proof sketch…** writes one, M25), write the sketch as
`%@ sketch` lines if they are not there yet (keep the author's numbering), build the project, put `%@ implements` above
each block that implements steps, ask about every gap in `%@ question` notes instead of
guessing, add `%@ round 1 (ai): …`, check the file, and return it. Write no `checked` stamp:
the author's first hand-off writes it. Your round line takes the next number after the
author's.

## 3. Blocks

<!-- generated:sub-blocks -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
| Block | Sub-block | Body | Content |
| --- | --- | --- | --- |
| `problem` | `sorts` | declarations | Value sorts, such as `color = {r, g, b}.` |
|  | `instance` | declarations | Instance signature, such as `edge(elem, elem).` |
|  | `witness` | declarations | Witness signature, such as `col(elem, color).` |
|  | `encoding` | clingo | Any clingo program; no `#show` |
|  | `exists` (repeatable) | clingo | Quantified block (spec §7) |
|  | `forall` (repeatable) | clingo | Quantified block (spec §7) |
|  | `check` | clingo | Final check of a quantified problem (spec §7) |
|  | `fragment` | clingo | Encoding used for gadgets; defaults to the encoding |
|  | `reference` | clingo | A second, independent decider (M14): plain clingo, may call Lua; tests on the problem compare it with the encoding |
|  | `parameter` | clingo | The parameter (M16), derived from the instance as `param(N)`; or write `parameter k.` for an instance fact |
|  | `observe` | clingo | Rules with heads `state/2` or `summary/2` |
|  | `view` | declarations | Drawing declarations |
| `instance` | `facts` | clingo | Clingo, normally ground facts |
|  | `layout` | clingo | Positions, such as `pos(a, 40, 120).`; never affects semantics |
| `gadget` (concrete) | `params` | declarations | Integer parameters with defaults, such as `w = 3.` |
|  | `ports` | declarations | Ground terms naming elements; become `port/1` facts |
|  | `facts` | clingo | Clingo, normally ground facts |
|  | `observe` | clingo | Rules with heads `state/2` or `summary/2` |
|  | `layout` | clingo | Positions, such as `pos(a, 40, 120).`; never affects semantics |
| `gadget … composite` | `params` | declarations | Integer parameters with defaults, such as `w = 3.` |
|  | `ports` | declarations | Ground terms naming elements; become `port/1` facts |
|  | `parts` | clingo | Clingo deriving `place/2`, `glue/2`, `expose/2`, `param/3` |
|  | `facts` | clingo | Clingo, normally ground facts |
|  | `observe` | clingo | Rules with heads `state/2` or `summary/2` |
|  | `combine` | clingo | Clingo over `child/2` atoms |
|  | `layout` | clingo | Positions, such as `pos(a, 40, 120).`; never affects semantics |
| `gadget … stub` | `ports` | declarations | Ground terms naming elements; become `port/1` facts |
| `contract` | `assuming` | clingo | Integrity constraints over interface atoms |
|  | `spec` | clingo | Clingo whose projected answer sets are the allowed interface states |
|  | `table` | declarations | One interface state per statement |
| `property` | `assuming` | clingo | Integrity constraints over interface atoms |
| `reduction` | `rules` | clingo | Clingo deriving `place/2`, `glue/2`, `out/1`, `param/3` |
|  | `accept` | clingo | Integrity constraints over `child/2` atoms |
|  | `forward concrete` | clingo | Forward witness map over witness atoms |
|  | `forward abstract` | clingo | Forward witness map over interface states |
|  | `backward concrete` | clingo | Backward witness map over witness atoms |
|  | `backward abstract` | clingo | Backward witness map over interface states |
| `test` | `instances` | clingo | Clingo program; one source instance per answer set |
| `synthesis` | `ports` | declarations | Ground terms naming elements; become `port/1` facts |
|  | `fixed` | clingo | Facts every candidate of a synthesis has (M17) |
| `generator` | `instances` | clingo | Clingo program; one source instance per answer set |
<!-- /generated -->

Required sub-blocks: a problem needs `instance` and `witness`, and either `encoding` or a
sequence of `exists`/`forall` blocks followed by `check` as its last sub-block. A concrete gadget
needs `ports` and `facts`; a composite `ports` and `parts`; a stub `ports`. A contract has
exactly one of `spec` and `table`. A property has exactly one formula. A reduction needs
`rules`. A test has exactly one of `instances { … }` and `instances from …`, and not both
`sample` and `limit`.

What each clingo sub-block sees and must derive:

| Sub-block                   | Sees                                                | Derives                                    | Constraint                                                                                                                                                                                               |
| --------------------------- | --------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `encoding`, `fragment`      | sort facts, instance facts, `port/1` (gadgets)      | witness atoms                              | no `#show`, `#minimize`, `#maximize`, weak constraints                                                                                                                                                   |
| `reference`                 | sort facts, instance facts, Lua table `instance`    | nothing required; witness atoms optional   | as `encoding`; used only by tests on the problem; with `#script (lua)` the tool prepends a Lua table `instance` (predicate name to a list of argument lists; integers as numbers, other terms as their text)                                         |
| `exists`, `forall`, `check` | sort facts, instance facts, earlier blocks' atoms   | witness atoms                              | as above; decided by the quantified solver (section 6)                                                                                                                                                   |
| `observe`                   | witness atoms, instance facts, `port/1`, sort facts | `state/2`, `summary/2`                     | the only place besides `spec` and `combine` to derive them                                                                                                                                               |
| `facts`                     | sort facts, gadget parameters as constants          | instance facts                             | ground facts are linted (L05); rules are legal                                                                                                                                                           |
| `assuming`                  | interface atoms, `port/1`, sort facts               | nothing                                    | integrity constraints only                                                                                                                                                                               |
| `spec`                      | sort facts, `port/1`                                | `state/2`, `summary/2`, helpers            | its projected answer sets are the allowed states                                                                                                                                                         |
| `parts`                     | sort facts, `port/1` of the composite, parameters   | `place/2`, `glue/2`, `expose/2`, `param/3` | exactly one answer set (L06, also at ground time); names checked (L07, L08) at ground time; instance name `self` reserved                                                                                |
| `combine`                   | `child/2`, sort facts, `port/1` of the composite    | `summary/2`                                | used only by the abstract relation                                                                                                                                                                       |
| `rules`                     | source instance, sort facts of both problems        | `place/2`, `glue/2`, `param/3`, `out/1`    | exactly one answer set per source instance (L06, also at ground time); names checked (L07, L08) and `out` facts checked against the target signature (L05) at ground time; instance name `self` reserved |
| `accept`                    | source instance, `place/2`, `out/1`, `child/2`      | nothing                                    | integrity constraints; used only in abstract mode                                                                                                                                                        |
| `forward concrete`          | source instance and witness, `place/2`              | `wit/1`, `nowit/1`                         | exactly one answer set per witness (L06, also at ground time); no choice                                                                                                                                 |
| `forward abstract`          | source instance and witness, `place/2`              | `st/2`, `nost/2`                           | as above                                                                                                                                                                                                 |
| `backward concrete`         | source instance, `place/2`, `wit/1`, `rep/2`        | source witness atoms                       | as above                                                                                                                                                                                                 |
| `backward abstract`         | source instance, `place/2`, `st/2`                  | source witness atoms                       | as above                                                                                                                                                                                                 |
| `instances`                 | sort facts of the source problem                    | source instance facts                      | one source instance per answer set, projected onto the source instance signature; `#const` is allowed                                                                                                    |
| `layout`                    | nothing                                             | `pos/3`                                    | never affects semantics                                                                                                                                                                                  |

### Drawing: `view` and `layout`

`view` and `layout` never affect a check; an agent can leave both out. The app's canvas draws
the ground facts of a concrete gadget or an instance, and writes its edits back as text, only
to `facts`, `ports` and `layout`.

- **`view`** (in a problem) says how predicates are drawn. A `vertex` or `attr` predicate has
  exactly one `elem` argument. A `link` joins two `elem` arguments (`from X to Y` names them
  when there are more) and is directed unless `undirected` is written. `paint` colours or
  marks an element (one `elem` argument) or a line (two); `fill V` takes the colour from the
  value argument `V`, through the palette or default colours per sort value.
- **Defaults** for a predicate without a line: unary over `elem`, a vertex; exactly two `elem`
  arguments, a directed link labelled by the other arguments; one `elem` argument and others,
  an attribute; three or more `elem` arguments, a hyperedge; no `elem` argument, fact table
  only. Witness predicates are an overlay: unary, a ring; one `elem` and one value of a
  declared sort, a fill; two `elem` arguments, a bold line.
- **`layout`** (in a gadget or an instance) holds `pos(E, X, Y)` facts with integer
  coordinates, `Y` growing downwards. Elements without one are placed automatically.
- A mistake in a `view` line is a warning without a lint code; the line is ignored.

```gdg
gadgetlab 1

problem col3 {
  sorts    { color = {r, g, b}. }
  instance { node(elem). edge(elem, elem). }
  witness  { col(elem, color). }
  encoding {
    1 { col(N,C) : color(C) } 1 :- node(N).
    :- edge(X,Y), col(X,C), col(Y,C).
  }
  view {
    vertex node(X)   shape circle.
    link   edge(X,Y) undirected.
    paint  col(X,C)  fill C palette { r: red. g: green. b: blue. }.
  }
}

instance triangle : col3 {
  facts  { node(a;b;c). edge(a,b). edge(b,c). edge(a,c). }
  layout { pos(a,0,0). pos(b,80,0). pos(c,40,60). }
}
```

## 4. Names

- **Sorts.** `elem` (instance elements), `int`, and declared value sorts such as
  `color = {r, g, b}`. Only `elem` arguments are renamed when a gadget is instantiated, and only
  `elem` constants can be glued. Element names, port names and sort values are ground terms and
  never strings.
- **Injected facts.** Every program of a problem gets one fact per sort value (`color(r).
color(g). color(b).`). Gadget programs get `port(P).` for each port. Parameters are passed as
  `-c name=value`.
- **Block names** are unique across the project and its includes. `implement` statements are not
  named blocks.
- **Parameters in facts.** In the `facts` of a gadget, the name of one of its parameters may
  stand where the signature expects an `int`: `params { d = 1. }` with `dur(j, d).` Any other
  constant there is L05. Arithmetic such as `dur(j, 2*d).` is legal too; it is then a rule
  for clingo, checked when the block is grounded.
- **Includes.** `include "<target>".` statements come directly after the version line. The
  target is an `https` URL or a path relative to the including file; other schemes and absolute
  paths are errors. Includes nest; each file is loaded once, so cycles are harmless. Blocks of
  included files are read-only in the app and share the one namespace (a clash is L04).
  Fingerprints cover included text. The CLI reads relative includes from disk and fetches URLs
  on every run. The app resolves a relative include against the URL the project was opened
  from (`?src=`), else against a folder the user chose, else among the library files of its
  bundled examples; it keeps fetched files in the browser until the user refreshes them.

<!-- generated:reserved-names -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
| Name | Meaning | May be defined in |
| --- | --- | --- |
| `port/1` | A port of the gadget; generated from `ports` | nowhere: the tool generates it |
| `state/2` | Interface atom: state of a port | `observe`, `spec`, `combine` |
| `summary/2` | Interface atom: a gadget-wide quantity | `observe`, `spec`, `combine` |
| `child/2` | Interface atom of a child, in abstract composition | nowhere: the tool generates it |
| `place/2` | An instance of a gadget | `parts`, `rules` |
| `glue/2` | Two ports are the same element | `parts`, `rules` |
| `expose/2` | A child port is a port of the composite | `parts` |
| `param/3` | A parameter value for an instance | `parts`, `rules` |
| `out/1` | A target fact added by a reduction | `rules` |
| `at/2` | Names element P of child I, as the term `at(I,P)` | nowhere: the tool generates it |
| `pos/3` | Canvas position of an element | `layout` |
| `wit/1` | A target witness atom that must hold | `forward concrete` |
| `nowit/1` | A target witness atom that must not hold | `forward concrete` |
| `st/2` | An interface atom of a placed instance that must hold | `forward abstract` |
| `nost/2` | An interface atom of a placed instance that must not hold | `forward abstract` |
| `rep/2` | Relates a target element name to its representative | nowhere: the tool generates it |
| every sort name | One fact per value, injected into every program of the problem | nowhere: the tool generates it |
| `gl_*` | Atoms generated by the tool | nowhere |
| `self` | The instance name of the own facts of a composite, and of the `out` facts of a reduction | not as an instance name |
<!-- /generated -->

A user rule whose head uses a reserved name outside its owning sub-block is lint error L01.

## 5. Program assembly

The relation program of a gadget is assembled in this order:

1. sort facts of the problem, and `#defined` lines for its instance predicates (a gadget need
   not use every one);
2. the `fragment` sub-block of the problem, or else its `encoding` (for a quantified problem:
   all its blocks, read as existential, the "flattened reading");
3. the gadget's `facts`;
4. `port/1` facts;
5. observe rules: the problem's `observe` and the gadget's `observe`, both when both exist; when
   neither exists, a default rule `state(P, w(V1, …, Vn)) :- port(P), w(P, V1, …, Vn).` per
   witness predicate `w` with exactly one `elem` argument (first argument), written `state(P,w)`
   when `w` has no other argument;
6. the `assuming` constraints of the property or contract, then query constraints;
7. `#defined state/2. #defined summary/2.` and `#show state/2. #show summary/2.`

The relation is enumerated with `-n 0 --project` (all models, projected onto the shown atoms).
Clingo messages are mapped back to the project file through a per-line source map.

The fully assembled program of `or2` from the worked example:

<!-- generated:assembled-or2 -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
```clingo
% clingo or2.lp -n 0 --project
color(r). color(g). color(b).
#defined node/1. #defined edge/2.

1 { col(N,C) : color(C) } 1 :- node(N).
:- edge(X,Y), col(X,C), col(Y,C).

node(a;b;out;x;y;t;f;base).
edge(t,f). edge(f,base). edge(t,base).
edge(a,x). edge(b,y). edge(x,y). edge(x,out). edge(y,out).

port(a). port(b). port(out). port(t). port(f). port(base).

% state of a port, relative to the palette ports t, f, base
state(P,tt) :- port(P), col(P,C), col(t,C).
state(P,ff) :- port(P), col(P,C), col(f,C).
state(P,bb) :- port(P), col(P,C), col(base,C).

#defined state/2. #defined summary/2.
#show state/2. #show summary/2.
```
<!-- /generated -->

## 6. Semantics

**Interface relation.** For a gadget G over problem P:
R_G = { M restricted to state/2 and summary/2 : M is an answer set of the assembled program }.
R is a finite set of interface states; each state is a finite set of ground atoms. The empty
relation means the gadget has no solution; a state with no atoms is written `empty`.

**Properties.** A property is true or false of R (and of the gadget's full program, for queries
that mention witness atoms or instance facts).

- `sat(L1, …, Ln)` is true iff some answer set satisfies all literals.
- `forced(L1, …, Ln)` is true iff every answer set satisfies all literals; it is evaluated as
  `!sat(not L1) & … & !sat(not Ln)`.
- `qsat(L1, …, Ln)` uses the quantified reading of a problem with quantified blocks: it is true
  iff the gadget's facts are a yes-instance when the `check` is extended by the `port/1` facts,
  the observe rules, the `assuming` constraints and "all literals hold". It uses the quantified
  blocks, never `fragment`. It costs one quantified decision, is answered on concrete gadgets
  and on the concrete side of a composite only, and equals `sat` on a problem with an
  `encoding`. Example: `sat(state(a,tt)) & !qsat(state(a,tt))` says that `a` can be true, but
  not against every choice of the universal blocks.
- Comparisons compare ground terms in clingo's order: integers < constants < strings < function
  terms (by arity, then name, then arguments).
- Every formula variable must be bound by an enclosing quantifier and may be bound only once.
  Inside query literals, `_` and variables inside `{ … }` are clingo's own.
- A quantifier domain `{v1, …}` lists any ground terms; they need not belong to a declared sort.
- A gadget parameter name in a term stands for its value. Terms allow integer `+ - *`.
- `assuming` constraints restrict the answer sets considered by every query.
- Comparisons bind tighter than `!`: `A = B`, `A != B` and `K >= 2` need no parentheses.
- Layer keywords (`in`, `on`, `for`, `exact`, `empty`, `sat`, …) are not reserved in clingo
  bodies or in terms: `in(X)` is a legal witness atom and `in` a legal state value, also inside
  `sat(…)`.

**Instances.** An instance is a yes-instance iff the problem's `encoding` together with its
facts has an answer set. The app decides an instance with its Solve button and paints the
solutions. The checker has no report for an instance of its own; tests decide instances
(`instances from a, b.` names instance blocks).

**Witnesses and explore (app only).** A witness of an interface state is an answer set whose
`state/2` and `summary/2` atoms are exactly that state, shown on its witness atoms. Explore
mode adds pinned ground atoms as constraints and shows the brave consequences (true in some
answer set: possible) and the cautious consequences (true in every answer set: forced). It runs
on a concrete gadget, on an instance, on a composite's flattened program (over flattened
element names), and on either side of an expanded reduction, read as an instance of its problem.

**Contracts.** S is the set of projected answer sets of `spec` (with sort facts and `port/1`
added), or the rows of `table`. `assuming` restricts both R and S. `exact`: R = S. `sound`:
R ⊆ S. `complete`: R ⊇ S. The diff reports rows in R only ("realisable but not allowed") and
rows in S only ("allowed but not realisable"). Contracts are checked at default parameter values.
A `table` row is its atoms separated by spaces, with a full stop at the end:

```gdg
contract varg_table on varg exact {
  table {
    state(base,bb) state(f,ff) state(neg,ff) state(pos,tt) state(t,tt).
    state(base,bb) state(f,ff) state(neg,tt) state(pos,ff) state(t,tt).
  }
}
```

**Composition.** A composite has a concrete and an abstract relation.

- _Concrete (flattening)._ Each child is flattened recursively; its ground facts are taken with
  its parameters (defaults, overridden by `param(I, K, V)`). Element `e` of instance `I` becomes
  `at(I, e)`; nesting gives `at(I, at(J, e))`. Only `elem` arguments are renamed. `glue` and
  `expose` join elements into classes (union-find); two child ports exposed under one name are
  thereby glued. Each class is named by the composite port in it (the least, if several), else by
  its least member in clingo's term order. In the composite's own `facts`, `at(I, P)` must name a
  port `P` of a placed instance `I`; a composite port name stands for itself; any other constant
  is an own element. Facts are rewritten to the class names and deduplicated. The relation is
  then computed as for a concrete gadget: sort facts, fragment, flattened facts, `port/1` of the
  composite, the observe rules of the problem and of the composite (or the defaults).
- _Which relation stands in for a child._ A concrete gadget: its own relation. A composite: its
  abstract relation, or its concrete one if its mode is `concrete`. A stub: its single exact
  contract, restricted by that contract's `assuming`. An implemented stub still stands in by its
  contract; `sound` and `complete` contracts never stand in.
- _Abstract._ The tool generates one program: `gl_inst(I,T)` per child, `gl_row(T,R)` and
  `gl_cell(T,R,A)` per row of each child's table, `gl_glue(I1,P1,I2,P2)` for glue (closed
  transitively) and `gl_expose(I,P,Q)`; then `1 { gl_pick(I,R) : gl_row(T,R) } 1 :- gl_inst(I,T).`,
  `child(I,A) :- gl_pick(I,R), gl_inst(I,T), gl_cell(T,R,A).`, constraints that glued ports carry
  the same set of states, `state(Q,V) :- gl_expose(I,P,Q), child(I,state(P,V)).`, and the
  composite's `combine` rules. Summaries of the composite come only from `combine`.
- _The `self` child._ The composite's own facts are an implicit concrete child named `self`. Its
  ports are the `at(I, P)` terms and composite port names its facts mention; it is glued to those
  ports. It is evaluated with the problem's fragment and observe rules, plus the element-kind
  facts (unary predicates with an `elem` argument, such as `node/1`) that concrete or composite
  children hold for those elements. Stubs give no kind facts; write them in `facts` when the own
  facts mention a stub's port.
- _Refinement._ In mode `both` (the default) both relations are computed: the composite is
  Verified if they are equal and Refuted otherwise, with the rows only in the abstract and only
  in the concrete relation. In mode `abstract` or `concrete` only that side is computed and the
  status is `ok`. If the concrete side needs an unimplemented stub, it is unavailable: status `ok`,
  "not refined".
- _Stubs and `implement`._ A stub's relation is its exact contract (status `ok`; the contract
  itself reports `ok`, "defines stub"). `implement S by G [with p -> q, …].` is Verified iff G's
  relation (the one that stands in for it), with each port `q` renamed to `p` (unnamed ports keep
  their names; the port sets must match), equals S's contract, both restricted by the contract's
  `assuming`. Flattening uses the implementation. The statement is reported as `S by G`.
- _Status propagation._ A result that used the contract of a stub that is unimplemented, or
  whose `implement` is not Verified (transitively), is `verified-assuming-stubs` instead of
  `verified`, with the message "assuming stubs: …".

**Reductions.** `rules` is grounded on one source instance (its facts, plus the sort facts of
both problems) and must have exactly one answer set. It yields `place(G,I)`,
`glue((I1,P1),(I2,P2))`, `param(I,K,V)` and `out(F)`. _Expansion_ flattens exactly as for a
composite without ports: element `e` of instance `I` becomes `at(I,e)` (nested: `at(I,at(J,e))`),
glued ports form classes, the representative of a class is its least member in term order, the
`out` facts are added (`at(I,P)` inside `F` must name a port `P` of a placed `I`; any other
constant is a new element), and duplicates are removed. The result is a target instance with a
provenance map. A reduction's own status is `ok`; its tests carry the verdicts.

**Tests.** A test takes source instances from `instances { … }` (each answer set, projected onto
the source instance signature, is one instance; `limit N` takes the first N, `sample N seed S`
takes N with `--rand-freq=1 --sign-def=rnd --seed=S`, which is not a uniform sample) or from
`instances from a, b.` (instance blocks). Since M21 it can also take them from a generator
block: `instances from g with n = 5, m = 21.` runs `g`'s `instances` program with those `-c`
constants (its `#const` lines are the defaults), projected onto the source signature, with the
source's sort facts. `instances from std:gen_3cnf …` names a library generator,
`library/std/gen_3cnf.gdg`, which is loaded as if included. Library generators: `gen_3cnf`
(`n`, `m`; sat3, nae3, oneinthree3), `gen_3cnf_planted` (`n`, `m`; every formula satisfiable),
`gen_cnf` (`n`, `m`, `k`; cnf), `gen_graph` (`n`; col3), `gen_graph_k` (`n`, `kmin`, `kmax`;
indset, vc, clique, domset), `gen_digraph` (`n`; hamcycle), `gen_subsetsum` (`n`, `wmax`,
`tmax`), `gen_partition` (`n`, `wmax`), `gen_x3c` (`q`, `m`). `up to renaming.` keeps one
instance per class under renaming of elements (canonical form by colour refinement plus every
renaming within the classes, exact up to 5040 renamings, else the refined colouring;
undirected view links are read without direction); `test.summary.renamed = { dropped, exact
}`. `balance.` decides every source instance first and keeps equal numbers of yes and no (as
many as the smaller side has), in family order, dropping undecided ones;
`test.summary.balance = { yes, no, dropped }`. Both need a generator (L21). Per instance:

1. Decide the source instance with the source `encoding`.
2. Expand the reduction.
3. Decide the target. _Concrete_: the flattened target with the target's full `encoding` (the
   ground truth). _Abstract_: the program of abstract composition over the placed gadgets (each
   replaced by the relation that stands in for it; the `out` facts are an implicit child `self`
   evaluated with the target's fragment encoding and observe rules, with the element kinds of the
   ports they mention), plus the `accept` block, which sees the source instance, `place/2`,
   `out/1` and `child/2`. Abstract mode works with stubs.
4. Compare. `expect equivalent` checks both directions, `yes_to_yes` and `no_to_no` one. In mode
   `both` the concrete answer is compared with the source, and a differing abstract answer is its
   own failure kind (`abstract-concrete`). If both sides are yes-instances, check the witness maps.
   The other values of `expect` add checks; see "Kinds of reduction" below.

A test is `refuted` if any instance fails; otherwise `tested`, written "Tested (n instances)"
with n the instances decided on both sides. Timed-out instances are counted and named in the
message; if no instance is decided the test is `unknown`. With unimplemented stubs, mode `both`
runs the abstract level only and says so, and the message names the trusted stubs; mode
`concrete` is then an error. The message also says when no no-instance (or no yes-instance) was
among the instances. An instance of a quantified problem is decided by the quantified solver,
on either side; a quantified target is decided in mode `concrete` only (the default then; L11
otherwise). An instance whose decision needs more solver calls than the limit is undecided,
like a timeout, and the message counts such instances.

**Witness maps.** Up to four blocks, each with exactly one answer set per input; all see the
source instance, `place/2` and the sort facts of both problems.

- `forward concrete` sees a source witness as facts and derives `wit(A)`/`nowit(A)` over target
  witness atoms. Element names inside `A` are `at(I,e)` names; any name of a glued element may be
  used and is resolved to its representative. A name of no target element is an error.
- `forward abstract` sees a source witness and derives `st(I,A)`/`nost(I,A)` over interface atoms
  `A` of top-level placed instances `I` (or `self`).
- `backward concrete` sees the target witness as `wit(A)` facts, once per combination of names
  of its elements, and `rep(N,R)` for every name `N` and its representative `R`; above 200,000
  such facts only representative-named `wit` facts are supplied. It derives source witness atoms.
- `backward abstract` sees the chosen interface states as `st(I,A)` facts (one row per placed
  gadget) and derives source witness atoms.

A forward map passes iff the target (concretely, or the contract-level program with `accept`)
has a solution in which every `wit`/`st` atom holds and no `nowit`/`nost` atom does; otherwise
"forward map not extendable". A backward map is total: its derived atoms are the whole source
witness, every other witness atom false; it passes iff that is a solution of the source
instance, otherwise "backward map not a solution". Per yes-instance, up to `witnesses` source
witnesses and as many target witnesses are drawn with randomised heuristics (seed: the sample's
seed, or 0, plus the instance's index). `witnesses all.` enumerates every witness instead.
Witness maps need both problems unquantified (L11).

**Kinds of reduction.** `expect` takes one value or several, separated by commas: at most one
direction (`equivalent`, `yes_to_yes`, `no_to_no`; default `equivalent`), and any of
`parsimonious` and `levin`, which include `equivalent`; or `pls` alone.

- `parsimonious`: on each instance where both sides were decided, the solutions of the source
  and of the concrete target are counted (one call each, enumerating answer sets projected onto
  the witness signature); a yes-instance whose counts differ fails with `count-mismatch`
  ("numbers of solutions differ"). `InstanceRow.counts` holds the two numbers. Checked at the
  concrete level (L16 in mode `abstract`). For the gadget-level argument, state with `count(…)`
  that each interface state has at most one extension.
- `levin`: needs `forward concrete` and `backward concrete` (L16). The forward map is checked as
  total: the derived `wit` atoms are the whole target witness, every other target witness atom is
  false, and that must solve the target; otherwise `forward-not-solution` ("forward map not a
  solution"). `nowit` atoms are then redundant.
- `pls`: for PLS and other total search problems, whose encoding states that a witness is a
  solution (for PLS: a local optimum, no neighbour better). Every source instance must have a
  solution, else `no-solution`; the decision is checked as `yes_to_yes`; a backward map is
  required (L16) and is what the test is about: it must send each target solution to a source
  solution. Use `witnesses all.` to apply it to every solution of each image.
- `depends T1, … on S1, ….` in a reduction (any number of statements): the image restricted to
  the target instance predicates Ti is a function of the source instance restricted to the source
  instance predicates Si (`on nothing`: a constant). After all instances ran, the test groups them
  by their facts over S; within a group, every image must have the same facts over T (the
  flattened target, compared as ground atoms) as the group's first instance, else the later one
  fails with `dependency` ("image depends on more than declared"). `summary.depends` gives, per
  statement, the number of groups, the groups with two or more instances (`compared`; only those
  test it, and the message says when none did) and the failing instances. Names of target
  elements count: a fixed-part element named after a varying-part source element is a dependency.
  Unknown predicates are L15. Use it for compilability (nu-comp) reductions, where the fixed part
  of the image depends only on the fixed part of the source and its size bound (make the bound a
  fact of the fixed part), and for prediction-preserving reductions, where examples and concepts
  are mapped separately.

**Known answers (M14).** An instance block may hold `expect yes.`, `expect no.` and
`expect count N.` (at most one answer and one count; `count 0` means no, and contradictions are
parse errors). The instance then gets an object report of kind `instance`: it is decided with the
encoding (the quantified solver for quantified problems), and for a count its solutions are
enumerated, projected onto the witness signature, up to the table row limit. `verified` if all
agree, `refuted` otherwise, with `known.answer`, `known.count` and one solution in
`known.witness`; a count beyond the row limit is `unknown`. `expect count` on a quantified problem
is L17. Instances without `expect` get no report.

**Tests on a problem (M14).** `test T on P` with P a problem needs `P.reference` (L17). Per
instance of the family: decide with the encoding (row `source`), decide with the reference (row
`reference`; one plain clingo call, even for a quantified P), and fail with
`reference-mismatch` where they differ (only one direction with `yes_to_yes` or `no_to_no`).
With `expect parsimonious` both sides' solutions are counted on the witness signature
(`count-mismatch`); the reference must derive a witness predicate (L17). `mode`, `levin` and
`pls` are L17; `witnesses` is ignored. The summary has `subject: "problem"`, with `source` the
encoding's answers and `target` the reference's, and `warnings`, from three sanity checks over
the family: the encoding never said no (or never yes); a witness predicate is true in no
solution (from the brave consequences of each yes-instance); for a problem with `fragment`, an
instance where the fragment (with the facts, `#defined port/1`) is unsatisfiable but the encoding
is not. Warnings appear in the message after "warning:" and never change the status.

**Synthesis (M17).** A `synthesis` block is a search space of concrete gadgets: `ports`,
`fixed` facts (default none), `inner A..B` inner elements named `x(1)…` (default 0..2; another
letter if a port starts with x), facts of the `use` predicates over the ports and inner
elements (elem arguments), sort values and `ints A..B` (default 0..2) as candidates (an
undirected-link predicate in one orientation, no loops), at most `facts N` added facts (default
8), and the order `minimise elements, facts` (default) or `facts, elements`. Each inner element
gets a kind (the problem's single unary elem predicate, or one listed in `use`) and must occur
in an added fact. Its target is every property (`sat`, `forced`, quantifiers, comparisons; no
`for`, `qsat`, `count`) and contract (`exact`, `sound`, `complete`) `on` it. Sizes are tried in
order; per size a counterexample-guided loop runs: a clingo program guesses a candidate; the
candidate is checked; a solution it lacks is required of the next candidate through a renamed
copy of the problem's fragment, observe rules and the target's `assuming`; a solution it should
not have is recorded and must be broken (violated constraint, unsupported atom, or broken choice
bound) by the next candidate. Learned constraints are necessary, so the first size with a passing
candidate is minimal within the schema (`found`), and exhausting all sizes gives `none`. A result
is verified by the ordinary checks. Encodings with disjunction, directives other than
`#defined`, or witness atoms from non-choice rules are searched one candidate at a time
(`mode: "enumeration"`). Limits: `synthesisCalls`, `synthesisIterations`. `check` reports
synthesis blocks and their targets `not-checked`. L19 covers malformed blocks.

**The standard library (M15).** `include "std:<name>".` resolves to the bundled file
`library/std/<name>.gdg` (in the CLI from the repository, in the app from the bundle; offline in
both). A library file may include other `std:` files only. Its blocks are read-only and named
`<name>` or `<name>_…`. The files: `cnf`, `sat3`, `nae3`, `oneinthree3`, `qcnf2`, `col3` (gadgets
`col3_palette`, `col3_varg`, `col3_or2`, composite `col3_clause3`, with properties), `indset`,
`vc` (gadgets `vc_edge`, `vc_tri`, composite `vc_clause` with a cost `combine`), `clique`,
`domset`, `hamcycle`, `mcclique`, `gridtiling`, `subsetsum`, `partition`, `x3c`. Each has a
`reference`, at least four known answers and a test on the problem; bounds are `k(int)`. The
signatures are listed in the guide page "The standard library" and in each file's `instance`
sub-block. Checking a project also checks the included blocks.

**The formula view (M15).** The view line `formula clause(C) lit(C,…,X,…,S,…) var(X) … pos neg.`
names a unary `elem` clause predicate, a literal predicate whose arguments include the clause
variable and the variable variable (both `elem`), an argument of a sort that holds both sign
values, and optionally an `int` position; then one or more unary `elem` variable predicates (one
group each) and the two sign values. The witness predicate drawn as truth is the first unary
`elem` witness predicate. It affects drawing only; a malformed line is a view warning.

**Parameters and claims (M16).** `parameter p.` in a problem names an instance predicate
`p(int)`: an instance's parameter is K of its one fact `p(K)`. `parameter { … }` is a sub-block
that sees the sort facts and the instance and must derive exactly one `param(N)` (one clingo
call per instance). Not exactly one value is an `error` failure of the instance. A reduction's
`parameter <= B.` checks, on every expanded instance of a test, that the image's parameter is at
most B; `size <= B.` (facts), `size facts <= B.` and `size elements <= B.` check the image's size
(elements: distinct elements after flattening). In B, `k` is the source's parameter and `n` the
source's size in the claim's measure; `/` rounds down. Failure kinds `parameter-bound` and
`size-bound`; `summary.claims` counts per claim; rows carry `parameter: { source, target }`.
Whether k' is a function of k alone is not checked (a kernel's is not); `depends k on k.` states
it where it holds. L18 covers malformed parameters and claims that need a missing parameter.

**FPT growth (M16).** When the source declares a parameter, a test groups its instances by the
source's parameter and fits, for each value with at least three distinct source sizes, the
exponent e of (image elements) ~ (source elements)^e by least squares on logarithms
(`summary.growth.byK`). If the exponents rise over three or more values of k, each by more than
0.25 and by at least 1 in all, `summary.growth.warn` is true and `summary.warnings` says that the
image looks like n^g(k), not f(k)·poly(n). A warning never changes the status.

**The grid view (M16).** `grid coord(C,I,J).` names an instance predicate with one `elem` (the
cell) and two `int` arguments (row, column). Every other instance fact whose first argument is a
cell is listed in it as the text of its remaining arguments; a witness atom with the same cell
and arguments marks the entry. Drawing only.

**Quantified problems.** A problem may replace `encoding` by blocks Q1 B1, …, Qk Bk (each
`exists` or `forall`, in the order written) and a `check` C. An instance I is a yes-instance
iff: Q1 answer set M1 of B1 with I, Q2 answer set M2 of B2 with I and M1, …, such that C with I
and M1, …, Mk has an answer set. So `exists` reads "for some answer set", `forall` "for every
answer set"; a `forall` block without answer sets makes the rest true, an `exists` block
without answer sets makes it false.

- Each block sees the instance and the atoms of the earlier blocks as facts. A block passes on
  the atoms of the predicates its own rules define; do not redefine an earlier block's
  predicate in a later block.
- Gadgets over a quantified problem use the **flattened reading**: every block is read as
  existential, so relations, `sat` and `forced` are about the jointly consistent interface
  states. Only `qsat` uses the quantified reading.
- Witness maps, abstract test mode and `expect parsimonious`, `levin` and `pls` are not
  available (L11); `depends` is. `instance` blocks of a
  quantified problem are decided with `gadgetlab decide` or in the app; explore mode is not
  available for them.
- A native alternative for the second level: write a saturation (disjunctive) encoding in an
  ordinary `encoding`; then everything works as for any problem.

**Statuses.**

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

A sweep's status is Refuted if any binding is refuted; else error; else Unknown; Verified only
if every binding is Verified.

What success looks like, by kind of object:

| Object | Status when all is well |
| --- | --- |
| Concrete gadget, stub | `ok`: the relation was computed (a stub's is its exact contract) |
| Composite in mode `both` with every stub implemented | `verified`: the refinement check holds |
| Composite in mode `abstract` or `concrete`, or with unimplemented stubs | `ok` |
| Property, contract | `verified`, or `verified-assuming-stubs` when it rests on a stub taken on trust |
| The exact contract that defines a stub | `ok`: there is nothing to compare it with |
| `implement` statement | `verified` |
| Reduction | `ok`, with the names of its tests in the message |
| Test | `tested`, with the number of instances; never `verified` |
| Problem, instance | no status: they have no check of their own |

So a project is in order when no object is `refuted`, `error`, `blocked` or `unknown`; `ok` is
not a weaker `verified`, it is the success status of objects that state no claim.

## 7. Evaluation

**Relations.** One clingo call per gadget and parameter binding, with all models projected onto
the interface atoms. More rows than the table limit, a timeout or cancellation gives Unknown.

**Properties.**

1. Compute the relation once per binding of the `for` clause (with `assuming`), and cache it.
2. Classify each query. A query whose literals are all ground interface atoms, optionally
   negated by `not`, is answered from the table. Any other query costs one clingo call: the
   relation program plus `gl_q :- L1, …, Ln.` and `:- not gl_q.` (`forced` negates a literal
   through `gl_n(k) :- L.` and `not gl_n(k)`).
3. Expand quantifiers with short-circuiting, and memoise queries by ground text.
4. On failure, report the falsifying binding of the outermost `forall` variables, every query
   evaluated under it with its value and source (`table` or `solver`), and a witness for each
   true query: the matching interface state, or the solver model's interface and witness atoms.

A `qsat` query is one quantified decision (below), with its own call budget; its solver calls
also count towards the property limit.

If the relation exceeds the table limit, every query falls back to a solver call. Reaching the
solver-call limit gives Unknown. A limit never gives Verified.

**Tests.** One clingo call for the generator (`-n N --project`, randomised for `sample`). Then
per instance: one call to decide the source (returning up to `witnesses` witnesses when forward
maps exist), one to ground `rules` (two models asked, to check uniqueness), one per level to
decide the target, and two per witness and map block (the map, then its check; a check is made
once per distinct set of derived atoms). Child relations and flattened gadgets are computed once
and shared by all instances. Instances run concurrently on the engine pool. Every call has the
test's `timeout` (default 10 s); a call that runs out makes its instance a timeout. Tests never
run automatically in the app; their fingerprint covers the text of the test, its reduction, both
problems, the gadgets it can place and the named instances.

**Contracts.** Compute R (gadget plus `assuming`) and S (`spec` plus `assuming`, or the table
rows filtered through `assuming` by clingo), and compare as sets. For a composite, R is the
relation that stands in for it (abstract, or concrete in mode `concrete`), with `assuming`
applied to the generated program; for a stub, its contract with both `assuming` blocks.

**Composites.** Ground `parts` (one clingo call unless it holds only ground facts), then each
side by its mode: the abstract side needs each child's relation (recursively) and, if the
composite has own facts, the relation of `self`; the concrete side needs each child's ground
facts. Properties of a composite in mode `both` are evaluated on each side and report a binding
per side (`side`: `abstract` or `concrete`); the status combines them. On the abstract side and
on stubs every query must consist of interface atoms only and is answered from the table;
otherwise the result is an error, which in mode `both` becomes `not-checked` on the abstract
side and leaves the verdict to the concrete side. A witness of a composite row is computed on
the flattened program, over flattened element names.

**Fingerprints and caching.** Every check has a fingerprint: SHA-256 over the assembled programs
(comments inside clingo bodies included), constants, solve options, formula (whitespace and
comments normalised), witness signature, limits and engine version. Source positions are not
included. Checks on composites and stubs, and `implement` checks, fingerprint instead the text
of every block they depend on: the problem, the gadgets a composite places (every gadget of the
problem if a `place` has a variable gadget name), and a stub's contracts and implementation. Only definite results (`ok`, `verified`, `refuted`) are cached. A result whose
fingerprint differs from the current one is Stale.

**Live checking in the app.** After an edit and a 300 ms pause, the active gadget's relation,
properties and contracts (and, for a stub, its `implement` check; for an instance its known
answer; for a problem the known answers of its instances) run within the
automatic-check budget; tests never run automatically, but **Run all checks** includes them; checks over budget stay Stale
until run explicitly.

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

**Quantified decisions.** The quantified solver is a recursive procedure over the blocks:

1. `exists` level: enumerate the block's answer sets under the current context (the instance
   and the atoms passed on so far); succeed on the first that makes the rest true.
2. `forall` level: look for an answer set that makes the rest false; succeed if there is none.
3. After the last block: one call of `check` under the context.
4. Shortcut: if the last block is `forall` and the check is deterministic, every constraint
   `:- B.` of the check becomes `gl_viol :- B.`, and one call of the block with the check and
   `:- not gl_viol.` looks for a counterexample. The check counts as deterministic when it has
   only facts, constraints and normal rules without recursion through `not`, aggregates or
   conditional literals: no choice rule, disjunction, weak constraint or directive other than
   `#const` and `#defined`. Otherwise the solver enumerates.
5. Results are memoised on the context, projected onto the predicates that later blocks name.
   Every solver call counts towards the limit "solver calls per quantified decision" (20,000);
   past it, or on a timeout of one call, the answer is Unknown. A limit never gives an answer.

The cost is one check call per combination of answer sets of the blocks in the worst case, so
keep the blocks of test instances small (a handful of quantified variables per block).

## 8. Lint codes

<!-- generated:lint-codes -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
| Code | Rule | Severity |
| --- | --- | --- |
| [L01](#l01) | A reserved name is defined outside the block that owns it | Error |
| [L02](#l02) | `#show`, `#minimize`, `#maximize` or a weak constraint in a user block | Error |
| [L03](#l03) | A Lua script defines `main` | Error |
| [L04](#l04) | Duplicate block name, duplicate sub-block, or unknown sub-block for the block kind | Error |
| [L05](#l05) | A ground fact in `facts` uses an undeclared predicate, a wrong arity, or a value outside its declared sort | Error |
| [L06](#l06) | Choice rule or disjunction in `rules`, `parts`, `forward` or `backward` | Error |
| [L07](#l07) | Unknown gadget, instance or port in `place`, `glue`, `expose`, `param`, or `implement` | Error |
| [L08](#l08) | A gadget placed in a composite or reduction belongs to a different problem than its host or target | Error |
| [L09](#l09) | A composite contains itself, directly or through other composites | Error |
| [L10](#l10) | A stub without exactly one `exact` contract | Error |
| [L11](#l11) | Witness maps, abstract test mode, or `expect parsimonious`, `levin` or `pls` on a problem with quantified blocks | Error |
| [L12](#l12) | A witness predicate has two or more `elem` arguments and no `observe` rules exist | Warning |
| [L13](#l13) | The problem has no unary predicate for some element kind | Warning |
| [L14](#l14) | A declared port occurs in no fact | Warning |
| [L15](#l15) | A `depends` statement names a predicate that is not in the instance signature of its problem | Error |
| [L16](#l16) | `expect levin` without both concrete witness maps, `expect pls` without a backward map, or `expect parsimonious` or `levin` in mode abstract | Error |
| [L17](#l17) | A test on a problem without a `reference`, with an option for reductions only (`mode`, `levin`, `pls`), or with `expect parsimonious` when the reference derives no witness predicate; `expect count` on an instance of a problem with quantified blocks | Error |
| [L18](#l18) | A parameter that names no unary `int` instance predicate, is declared both ways, or whose `parameter` sub-block derives no `param/1`; a claim `parameter <= …` whose target has no parameter, or a bound that uses `k` when the source has none | Error |
| [L19](#l19) | A synthesis block whose `use` names no instance predicate, with no property or contract on it, whose inner elements have no unary element predicate to be, or with a target the search cannot use (a `for` sweep, `qsat` or `count`) | Error |
| [L20](#l20) | A malformed review note (a `%@` line, added in M19): an unknown keyword, a missing id or author, a reply to an unknown id, a duplicate id, or a sketch step that the sketch does not define | Warning |
| [L21](#l21) | A test that names a generator wrongly: `std:<name>` or `with` naming something other than one generator block, a `with` constant the generator does not declare with `#const`, or `balance` or `up to renaming` on a test with instance blocks (added in M21) | Error |
<!-- /generated -->

Errors without a code: syntax errors, malformed declarations, unresolved block references
(unknown problem after `:`, gadget after `on`, reduction in a test, instance in
`instances from`), and formula errors (unbound or rebound variable, unknown sort in a domain,
undeclared or repeated swept parameter, non-integer sweep domain).

Minimal failing examples, each assuming the problems `sat3` and `col3` and the gadget `palette`
of the worked example (section 10), with the fix:

### L01

```gdg lint L01
gadget l01 : col3 { ports { a. } facts { node(a). state(a,tt). } }
```

Fix: derive `state/2` only in `observe`, `spec` or `combine`.

### L02

```gdg lint L02
gadget l02 : col3 { ports { a. } facts { node(a). #show node/1. } }
```

Fix: remove `#show`, `#minimize`, `#maximize` and weak constraints.

### L03

```gdg lint L03
gadget l03 : col3 {
  ports { a. }
  facts { node(a).
    #script (lua)
    function main(prg) end
    #end.
  }
}
```

Fix: do not define `main` in Lua.

### L04

```gdg lint L04
gadget l04 : col3 { ports { a. } facts { node(a). } facts { edge(a,a). } }
```

Fix: one sub-block of each name; required sub-blocks present; unique block names.

### L05

```gdg lint L05
gadget l05 : col3 { ports { a. } facts { node(a). edgy(a,a). } }
```

Fix: use declared predicates with the declared arity and sorts.

### L06

```gdg lint L06
reduction l06 : sat3 -> col3 { rules { { place(palette, pal) }. } }
```

Fix: no choice rules or disjunction in `rules`, `parts`, `forward …`, `backward …`.

### L07

```gdg lint L07
gadget l07 : col3 composite { ports { a. } parts { place(nosuchgadget, i). expose((i,a), a). } }
```

Fix: place existing gadgets and use their port names.

### L08

```gdg lint L08
gadget s08 : sat3 { ports { x. } facts { var(x). } }
gadget l08 : col3 composite { ports { x. } parts { place(s08, i). expose((i,x), x). } }
```

Fix: place gadgets of the host's (or the reduction target's) problem.

### L09

```gdg lint L09
gadget l09 : col3 composite { ports { a. } parts { place(l09, i). expose((i,a), a). } }
```

Fix: no composite may contain itself.

### L10

```gdg lint L10
gadget l10 : col3 stub { ports { a. } }
```

Fix: give each stub exactly one `exact` contract.

### L11

```gdg lint L11
problem q11 {
  instance { v(elem). }
  witness  { t(elem). }
  exists   { { t(X) } :- v(X). }
  check    { :- v(X), not t(X). }
}
reduction l11 : q11 -> col3 { rules { place(palette, pal). } forward concrete { wit(col(at(pal,t),r)). } }
```

Fix: no witness maps, abstract test mode, or `expect parsimonious`, `levin` or `pls` with
quantified problems.

### L12

```gdg lint L12
problem l12 {
  instance { node(elem). edge(elem, elem). }
  witness  { pick(elem, elem). }
  encoding { { pick(X,Y) } :- edge(X,Y). }
}
```

Fix: write `observe` rules (warning).

### L13

```gdg lint L13
problem l13 {
  instance { edge(elem, elem). }
  witness  { in(elem). }
  encoding { { in(X) } :- edge(X,_). }
}
```

Fix: declare a unary `elem` predicate per element kind (warning).

### L14

```gdg lint L14
gadget l14 : col3 { ports { a. z. } facts { node(a). } }
```

Fix: every port should occur in some fact (warning).

### L15

```gdg lint L15
reduction l15 : sat3 -> col3 { rules { place(palette, pal). } depends edge on colour. }
```

Fix: name instance predicates of the target before `on` and of the source after it.

### L16

```gdg lint L16
reduction l16 : sat3 -> col3 { rules { place(palette, pal). } }
test l16t on l16 { instances { var(x). } expect levin. }
```

Fix: `expect levin` needs `forward concrete` and `backward concrete`, `expect pls` a backward
map; `expect parsimonious` and `levin` need mode `concrete` or `both`.

### L17

```gdg lint L17
test l17 on sat3 { instances { var(x). } }
```

Fix: give the problem a `reference { … }`; drop `mode`, `expect levin` and `expect pls` from a
test on a problem; with `expect parsimonious`, let the reference derive the witness predicates;
use only `expect yes.` or `expect no.` on an instance of a quantified problem.

### L18

```gdg lint L18
problem p18 { instance { node(elem). } witness { in(elem). } encoding { } parameter node. }
```

Fix: name an instance predicate `k(int)`, or derive `param(N)` in `parameter { … }`; declare the
parameter of the target for `parameter <= …` and of the source for a bound with `k`.

### L19

```gdg lint L19
synthesis s19 : col3 { ports { a. } use wire. }
property s19_goal on s19 { sat(state(a,tt)). }
```

Fix: name instance predicates in `use`; write a property or contract on the block; inner
elements need a kind (list it in `use` when the problem has several unary elem predicates); no
`for`, `qsat` or `count` in a target.

### L20

```gdg lint L20
%@ question (ai): Is the palette shared?
```

Fix: a thread needs an id and its author, `%@ question #q1 (ai): …`; a reply names an existing
id; ids are unique; continuation lines follow a header; steps are sketch steps. A warning.

### L21

```gdg lint L21
generator g21 { instances { #const n = 2. node(v(1..n)). } }
test t21 on sat3_to_col3 { instances from g21 with m = 3. }
```

Fix: `with` passes only constants the generator declares with `#const`; `std:<name>` and
`with` name one generator block; `balance` and `up to renaming` need a generator.

## 9. CLI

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

- **Result cache** (M24): `check`, `notes --stamp|--prompt` and `tex` reuse definite results of
  unchanged checks from a disk cache keyed by the check's fingerprint (programs, options,
  limits, clingo version), in `$GADGETLAB_CACHE_DIR`, else `$XDG_CACHE_HOME/gadgetlab`, else
  `~/.cache/gadgetlab`, per version of the checker's code. A re-check of an unchanged project is
  nearly instant; the text output ends with `N results from the cache …`. `--no-cache` or
  `GADGETLAB_NO_CACHE=1` turns it off. Iterate freely: only what changed is checked again.
- `shrink` (M20) runs a test, takes its smallest failing instance (fewest facts) or
  `--instance n` (from 1), and shrinks it: remove elements with all their facts (halves, then
  smaller groups), then single facts (never the kind fact of an element that stays), then lower
  `int` arguments towards 0, keeping a step only if the instance still fails with the same
  failure kind. By default each step must stay in the family: the generator, with each `#const`
  of its `instances` block at its value or lower, must have an answer set equal to the
  candidate up to a renaming of elements (`within: family`). `--any` allows any instance over
  the signature. A test with `instances from` has no family (use `--any`); a `dependency`
  failure does not shrink. Prints the result and an `instance` block named `<test>_shrunk`;
  `--json` prints `{ gadgetlab, file, test, instance, status: shrunk|minimal|unknown|error,
  message, kind, original, facts, row, within, consts?, tried, timeMs }`. Exit code 0 when
  `shrunk` or `minimal`, 1 otherwise, 2 on a usage error.
- `explain` (M20) explains why a concrete gadget does not realise an interface state
  (`--row`, all its `state`/`summary` atoms) or why a ground `sat(L1, …, Ln)` query is false
  (`--query`): the gadget's program with its facts replaced by a subset, plus the requirement
  (the row exactly, or `:- not Li.` per literal), and `--assuming <block>`'s `assuming`. Starting
  from all facts, it removes non-port elements with their facts, then single non-kind facts,
  then kind facts no kept fact needs, keeping each removal while the program stays
  unsatisfiable. The result is subset-minimal for those steps. `--json`: `{ gadgetlab, file,
  gadget, status: explained|realisable|unknown|error, message, facts, elements, total,
  solverCalls }`. Exit code 0 when `explained`.
- **Coverage** (M20): every test on a reduction reports `test.coverage` in `check --json`.
  `rules`: per block (`rules` and each witness-map block), `runs` and, per rule with a body,
  `fired`, the runs on which a probe `gl_fired(k) :- <body>.` held (0 = never fired: the family
  does not exercise that rule). `rows`: per placed gadget at the abstract level, the relation's
  `rows`, the number `used` by some solution of some image (brave consequences of
  `gl_used(G,R) :- gl_pick(I,R), gl_inst(I,G).`), and the `unused` rows. A `tested` message
  ends with `coverage: …` when a rule never fired or a row was never used. A gap is no failure:
  some rows are impossible in context; it tells which parts the test is no evidence about.

- `notes` (M19) reads the review notes (part 2). Without options it prints the revision, the
  rounds, the sketch with the blocks implementing each step, the threads (open first) and the
  malformed note lines. `--json` prints `{ gadgetlab, file, revision, rounds: [{ n, author,
  text, line }], sketch: [{ step, text, line, implementedBy }], threads: [{ id, kind, author,
  status?, steps, block?, anchorLine?, anchorEnd?, line, text, replies: [{ author, text, line }],
  waitingFor }], checked?: { round, entries: { <block>: { status, hash } } }, problems: [{ line,
  message }] }`; `waitingFor` is `ai` when the thread's last word is the human's. `--prompt`
  checks the project and prints the hand-off Markdown (the protocol, the threads, the sketch,
  the statuses and the file). `--stamp` checks the project and writes the `%@ checked` stamp
  into the file; `--round <text>` first adds `%@ round <revision+1> (<author>): <text>`
  (`--author`, default `ai`). The stamp is the author's: as the AI, use `--stamp` only when the
  author asks you to hand off from the command line. `--round <text>` without `--stamp` (M25)
  adds only the round line, with no check: end your round with it. `--no-tests` leaves tests
  out. Exit code 0, 2 on a usage error.

- `notes --check` (M25) checks the project first (with the cache) and adds to each sketch entry
  `status` (`verified`, `tested`, `refuted`, `error`, `unknown`, `not-run`, `missing`: the worst
  among its implementing blocks; a reduction counts by the tests on it) and `blocks: [{ name,
  status, via? }]`. The hand-off (`--prompt`, and the app's) also lists each step's status and,
  under "Why the failing checks fail", the evidence of every refuted or failing check.
- `take` (M25) takes the author's hand-off into the project file: the newest copy in the
  downloads folder (`$GADGETLAB_DOWNLOADS`, `$XDG_DOWNLOAD_DIR`, the desktop's, `~/Downloads`)
  named `<name>.gdg`, `<name>(n).gdg`, `<name> (n).gdg` or `<name>-n.gdg` and newer than the
  project file, or `--from <file|dir>`. It refuses a non-project, an equal copy and a version
  with fewer rounds (`--force` overrides), keeps the old file as `<file>.bak`, and prints the
  added rounds, the dropped history and the line diff of the author's changes. `--json`:
  `{ gadgetlab, file, status: taken|none|same|older|invalid, message, from?, backup?, current?,
  revision?, rounds?, dropped?, added?, removed?, diff? }`. Exit code 0 when taken, 1 when
  nothing was taken (then the project file may already be current: read `notes --json`).
- `init [<dir>]` (M25) writes a GadgetLab section into `<dir>/CLAUDE.md` and the skill
  `.claude/skills/gdg-review/SKILL.md` for Claude Code (`--force` rewrites the skill).

- `tex` (M18) checks the project and writes into `--out` (default `tex`): `<block>.tex` per
  gadget and instance of the root file (or the named blocks) with a `tikzpicture` (layout
  positions, else a circle; view shapes, links, attributes, ports double-outlined) and, when the
  relation was computed, a `tabular` (one column per port and summary); composites get the table
  only; `summary.tex`, an `itemize` of every checked property, contract, implementation,
  refinement, known answer and test with the meaning of its status ("checked exhaustively",
  "tested on n instances … not a proof"); and `writeup.tex`, an `article` that inputs them
  (`tikz`, `shapes.geometric`, `fontenc` T1). Compile it from inside the directory. Exit code 0.

- `synth` runs synthesis blocks (all when none is named). Exit code 0 when every search ended
  `found` or `none`, 1 when one was `unknown` or `error` (or the project has errors), 2 on a
  usage error. `--json` prints `{ gadgetlab, file, results: [ { name, status, message, mode,
  stats: { inner, facts, iterations, candidates, learned, solverCalls, sizes }, gadget?: { text,
  facts, inner, added, elements, relation }, diagnostics, timeMs } ] }`; `gadget.text` is a
  gadget block named `<synthesis>_found`, ready to append to the project.

- `new problem` prints a new problem (the problem wizard): shapes `graph`, `digraph`, `cnf`,
  `numbers`, `sets`, `schedule`; witnesses `subset`, `colouring`, `assignment`, `order`. The
  output has the signature, the guess, `% TODO` lines for the constraints, a `reference`
  skeleton, observe rules, a view, instances `<name>_yes` (`expect yes.`) and `<name>_no`
  (`expect no.`, Refuted until the constraints exist) and `test <name>_encoding on <name>`. It
  parses and passes lint. `--pred edge=adj` renames a role; `--blocks` leaves out the version
  line. Exit code 2 on bad options.

- `check` loads the project and its includes (https URLs, paths relative to the including
  file, and `std:<name>` from the repository's `library/`), lints it, computes the relations of concrete gadgets, and checks their properties and
  contracts, composites and `implement` statements, and runs every test. `--only <name>`
  restricts to one block and its dependencies. `--no-tests` leaves the tests out (they are
  reported `not-checked`).
- A test's JSON has `test.options` (defaults filled in), `test.summary`, and `test.rows`: every
  instance that did not pass, with its `facts`, answers, sizes and `failures`. A failure has a
  `kind` (`yes-to-no`, `no-to-yes`, `abstract-concrete`, `forward-not-extendable`,
  `backward-not-solution`, `error`), a `level`, and for witness maps the `input` witness and the
  `derived` atoms.
- `export` checks one object and writes each clingo call as a standalone
  `.lp` file with a header giving the exact command (`clingo f.lp -n 0 --project` for relations,
  `-n 1` for queries, plus `-c` constants) and the expected outcome. For a test it writes the
  generator call and the calls of one instance (the first failing one, else the first), with
  the exact model count and, for seeded draws, `--rand-freq=1 --sign-def=rnd --seed=S`.

- `decide` answers, for every `instance` block or for the named ones, whether it is a
  yes-instance of its problem: one line per instance (`yes-instance`, `no-instance`, `Unknown:
…`). Instances of quantified problems go through the quantified solver, and the line gives
  the number of solver calls and whether the shortcut applied; `--calls <n>` sets the call
  limit. Where the outermost block decides the answer, its answer set is printed: a winning
  choice of a leading `exists` block on a yes-instance, or a choice of a leading `forall` block
  that the rest cannot answer on a no-instance. `--json` prints
  `{ instances: [{ name, problem, quantified, answer, message?, move?, witness?, solverCalls?,
shortcut? }] }`. Exit code 0 iff every instance is decided.

| Exit code | Meaning                                                                     |
| --------- | --------------------------------------------------------------------------- |
| 0         | No error diagnostic, and every check that ran is `ok` or `verified`         |
| 1         | An error diagnostic, or a `refuted`, `unknown`, `error` or `blocked` object |
| 2         | Usage error, unknown block name, or unreadable project file                 |

`not-checked` objects do not affect the exit code. The JSON output of `check --json`:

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

### Files and links

- **Fragment files.** A fragment is an ordinary `.gdg` file with one problem, instance or
  gadget; a gadget takes its properties and contracts along. The app exports and imports them
  (toolbar, Export). A fragment does not contain what its block depends on. On import, a name
  that is taken is renamed or the block is left out; renaming a gadget rewrites the headers of
  the fragment's properties and contracts on it, and nothing inside bodies.
- **Share links.** `<app>/#p=<data>` carries a project: its UTF-8 text, compressed with deflate
  (zlib format, as `CompressionStream('deflate')` writes it) and encoded as base64url without
  padding. The app warns above 8,000 characters of data and refuses above 100,000. Included
  files are not part of the link.
- **Hosted files.** `<app>/?src=<url>` opens the file at an `https` URL, or at a path relative
  to the app such as `examples/sat3_to_vc.gdg`. Adding `#tour` starts a gallery example's tour.
- **Deep links.** The fragment holds `key=value` pairs separated by `&`: `p`, `help` (a help
  page, such as `help=guide/compose` or `help=ai`), `tour`, and `playground`.
- **Published files.** Beside the app: this page as `ai-reference.md`, the guide pages as
  `guide/<page>.md`, the examples as `examples/<name>.gdg`, and `llms.txt`, which links to all
  of them.

## 10. Complete examples

### The worked example: 3-SAT to 3-colouring

With the four witness-map blocks. Expected: `palette`, `varg`, `or2` are `ok` (21 rows for
`or2`); `varg_bool`, `or2_iff`, `or2_spec`, `clause3`, `clause3_iff` are `verified`; the reduction is
`ok` and both tests, `small` and `tiny`, are `tested`.

<!-- generated:worked-example -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
```gdg
gadgetlab 1

% 3-SAT to 3-colouring: the worked example of the specification (section 11),
% with the four witness-map blocks of section 6 and the contract of section 4.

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

% the contract of section 4: under the assumption that only base carries the
% base colour, or2 is an OR whose output may also be true with one true input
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

% a sample is not uniform: all 2000 instances of `small` are satisfiable. This test runs
% every formula with one variable and three clauses: 512 instances, 42 of them unsatisfiable
test tiny on sat3_to_col3 {
  instances {
    var(x).  clause(c(1..3)).
    1 { lit(C,I,x,S) : sign(S) } 1 :- clause(C), I = 1..3.
  }
  limit 1000.
  expect equivalent.
  mode both.
}
```
<!-- /generated -->

### For-all-exists 3-CNF to 2-colouring extension (quantified)

Both problems have quantified blocks. The shipped example (`examples/qcnf2_to_colext2.gdg`)
takes the four gadgets from an included library file, `include "lib/col3_gadgets_colext2.gdg".`
A gadget belongs to one problem, so the gadgets of the worked example are repeated over
`colext2`; under the flattened reading they have the same relations.

```gdg check
gadgetlab 1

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

gadget palette : colext2 {
  ports { t. f. base. }
  facts { node(t;f;base). edge(t,f). edge(f,base). edge(t,base). }
}

gadget varg : colext2 {
  ports { pos. neg. t. f. base. }
  facts {
    node(pos;neg;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(pos,neg). edge(pos,base). edge(neg,base).
  }
}

gadget or2 : colext2 {
  ports { a. b. out. t. f. base. }
  facts {
    node(a;b;out;x;y;t;f;base).
    edge(t,f). edge(f,base). edge(t,base).
    edge(a,x). edge(b,y). edge(x,y). edge(x,out). edge(y,out).
  }
}

gadget clause3 : colext2 composite {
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

reduction qcnf2_to_colext2 : qcnf2 -> colext2 {
  rules {
    place(palette, pal).
    place(varg, v(X))    :- avar(X).
    place(varg, v(X))    :- evar(X).
    place(clause3, c(C)) :- clause(C).
    glue((v(X),S), (c(C),in(I))) :- lit(C,I,X,S).
    glue((G,K), (pal,K)) :- place(_,G), G != pal, K = (t;f;base).
    out(pre(at(v(X),pos))) :- avar(X).
    out(node(u0)). out(pre(u0)).
    out(edge(u0, at(pal,f))). out(edge(u0, at(pal,base))).
  }
}

test small on qcnf2_to_colext2 {     % the target is quantified: mode concrete by default
  instances {
    avar(a(1..2)).  evar(e(1..2)).  clause(c(1..3)).
    v(X) :- avar(X).  v(X) :- evar(X).
    1 { lit(C,I,X,S) : v(X), sign(S) } 1 :- clause(C), I = 1..3.
  }
  sample 40 seed 2.
}
% expect: or2=ok clause3=verified qcnf2_to_colext2=ok small=tested
```

The vertex `u0` is adjacent to `f` and `base`, so its colour is the colour of `t`; a universal
variable is true iff its `pos` vertex has the colour of `u0`. Without `u0` the existential
player chooses which colour means true, and the test reports no-instances mapped to
yes-instances.

### Further gallery examples

Thirteen more complete projects ship in `examples/` and are published beside this file (see
section 9, "Files and links"). They are golden tests: each has its relations, statuses and test
summaries checked in.

| File                               | Shows                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `examples/sat3_to_vc.gdg`          | 3-SAT to Vertex Cover: budget, `fragment`, cost `summary`, `combine`, `accept`, all four witness maps                           |
| `examples/partition_to_sched2.gdg` | Partition to two-machine scheduling: `params`, `param/3`, a `for` sweep, per-machine load summaries, `instances from`           |
| `examples/sat3_to_hamcycle.gdg`    | 3-SAT to directed Hamiltonian Cycle: a non-local target, hand-written `observe`, properties over witness atoms, `mode concrete` |
| `examples/qcnf2_to_colext2.gdg`    | The quantified example above, with its library file `examples/lib/col3_gadgets_colext2.gdg`                                     |
| `examples/review_sat3_to_is.gdg`   | Review notes (part 2): a proof sketch S1 to S5, `implements` lines, three rounds, resolved and open threads, a highlight inside `backward concrete`, the `checked` stamp of round 2 |
| `examples/sat3_to_is.gdg`          | 3-SAT to Independent Set: target edges written with `out/1`, which the contract level sees in the implicit child `self`; a deliberately broken second reduction tested with `expect yes_to_yes` |
| `examples/clique_to_mcclique.gdg`  | Clique to Multicoloured Clique: an fpt-reduction (the parameter is copied); no gadgets, only `out/1`; concrete witness maps |
| `examples/qbf_to_acol.gdg`         | QBF with any prefix to an alternating colouring game, both PSPACE-complete: each encoding evaluates its game tree bottom-up over bit-vector assignments (`**`, `&`); gadgets from `examples/lib/col3_gadgets_acol.gdg` |
| `examples/nae3_to_col3.gdg`        | NAE-3-SAT to 3-colouring, the solution of the user guide's exercise: a clause is a triangle joined to its literal nodes; a `spec` contract with `assuming`; abstract witness maps |
| `examples/sat4_to_sat3.gdg`        | Parsimonious and Levin: 4-SAT to 3-SAT with a defined split variable; gadget `params` for literal signs; `count(…) <= 1` properties; `expect parsimonious, levin`; the textbook split as a second reduction that is equisatisfiable but not parsimonious |
| `examples/sat3_to_col3_levin.gdg`  | Levin: the worked example with a total `forward concrete` map that colours every vertex, `expect levin` |
| `examples/naeflip_to_cutflip.gdg`  | PLS: positive NAE-Max-3SAT/flip to Max-Cut/flip; encodings of local optimality with `#sum` gains; edges as elements so parallel edges keep their weights; `expect pls`, `witnesses all`, `mode concrete` |
| `examples/unsat_to_ci.gdg`         | Compilability: \*-3UNSAT (fixed part: the bound `dim`) to clause inference, both coNP with `forall` blocks; `depends var, clause, lit on dim.` |
| `examples/dnf_to_mdnf.gdg`         | Prediction-preserving (PAC): DNF to monotone DNF membership; `depends` for concepts and for examples; `expect parsimonious, levin` |
| `examples/sat3_to_vc_std.gdg`      | 3-SAT to vertex cover against `std:sat3` and `std:vc`, with the library gadgets; only the reduction and its test are written |
| `examples/subsetsum_to_partition.gdg` | Subset sum to partition against `std:subsetsum` and `std:partition`: two added items, a guard for targets above the total, `expect levin`; a second test from `std:gen_subsetsum` with `up to renaming` and `balance` |
| `examples/mcclique_to_gridtiling.gdg` | Marx's reduction against the library: `parameter <= k.`, `size elements <= k*k.`, the growth fit, total forward map (`expect levin`), the grid view |
| `examples/col3_synthesis.gdg`      | Synthesis: two `synthesis` blocks over `std:col3` with properties as targets (varg: 0 inner, 3 edges; or2: 2 inner, 5 edges), and the gadgets found, inserted and checked |
| `examples/vc_kernel.gdg`           | The Buss kernel, `std:vc` to itself: high-degree rule, isolated nodes, a size cut-off to `k(-1)`; `parameter <= k.`, `size elements <= k*k + k.`, mode `concrete` |

The budget of the Vertex Cover example, at both levels:

```gdg excerpt sat3_to_vc.gdg
reduction sat3_to_vc : sat3 -> vc {
  rules {
    place(vg, v(X))     :- var(X).
    place(clause, c(C)) :- clause(C).
    glue((v(X),S), (c(C),in(I))) :- lit(C,I,X,S).
    out(budget(N + 2*M)) :- N = #count { X : var(X) }, M = #count { C : clause(C) }.
  }
  % the contract-level budget: the inner costs, plus the literal nodes chosen
  accept {
    :- out(budget(K)), #sum { C,I   : child(I, summary(cost,C)) ;
                              1,X,S : child(v(X), state(S,in)) } > K.
  }
```

The numeric reduction of the scheduling example:

```gdg excerpt partition_to_sched2.gdg
reduction partition_to_sched2 : partition -> sched2 {
  rules {
    place(jobg, j(X))  :- item(X).
    param(j(X), d, W)  :- weight(X,W).
    % half the total weight, rounded down: an odd total leaves no schedule
    out(deadline(S/2)) :- S = #sum { W,X : weight(X,W) }.
  }
  accept {
    :- out(deadline(D)), M = (m1;m2), #sum { L,I : child(I, summary(load(M),L)) } > D.
  }
```

The fragment encoding and the observe rules of the Hamiltonian Cycle example:

```gdg excerpt sat3_to_hamcycle.gdg
  fragment {
    { next(X,Y) } :- arc(X,Y).
    :- node(X), 2 { next(X,Y) }.
    :- node(Y), 2 { next(X,Y) }.
    leaves(X)  :- next(X,_).
    entered(X) :- next(_,X).
    :- node(X), not port(X), not leaves(X).
    :- node(X), not port(X), not entered(X).
    % no closed cycle inside the gadget
    ends(X) :- node(X), not leaves(X).
    ends(X) :- next(X,Y), ends(Y).
    :- node(X), not ends(X).
  }
  % next/2 has two element arguments, so there are no default observe rules
  observe {
    state(P,leaves)  :- port(P), next(P,_).
    state(P,entered) :- port(P), next(_,P).
    state(P,idle)    :- port(P), not next(P,_), not next(_,P).
  }
```

## 11. Patterns and pitfalls

- **Synthesis.** Put everything known in `fixed` (palette, port kinds), keep `inner` small, and
  write the target as the property you would check by hand. `gadgetlab synth --json` gives the
  gadget's text to append.
- **Parameterised reductions.** Declare `parameter k.` in both problems, state
  `parameter <= <g(k)>.`, and for a kernel `size elements <= <h(k)>.`; give the test several
  source sizes per value of k so that the growth fit has data. W[1]-hardness from
  `std:mcclique`: one selection gadget per colour class, one verification gadget per pair, and a
  consistency link between the readings of one choice (grid tiling's diagonal).
- **Start from the library.** If both problems are in `std:`, include them and write only the
  reduction: their known answers and references are already checked, and the standard gadgets
  (`col3_*`, `vc_*`) are verified. Name your own blocks without the library's prefixes.
- **Trust the problems first.** Before any gadget: two or three known answers per problem, a
  `reference` written as a brute force (clingo without the encoding's tricks, or a Lua loop over
  `instance`), and `test … on <problem>` over a family small enough to have no-instances. A
  warning "the encoding never said no" means the family cannot catch a missing constraint.
- **The palette pattern.** Give every gadget the ports `t`, `f`, `base` and the triangle
  `edge(t,f). edge(f,base). edge(t,base).`, and glue all palettes together in the reduction.
  Duplicate facts vanish when ports are glued, and each gadget's states are defined on its own.
- **Observables relative to reference ports.** `state(P,tt) :- port(P), col(P,C), col(t,C).`
  reports colours relative to the palette and removes the colour symmetry from every relation.
- **Fragment encodings for global constraints.** A budget, connectivity or capacity constraint
  only makes sense on a whole instance; put the local part of the encoding in `fragment`.
- **Summaries and combine rules for costs.** Expose a cost as `summary(cost, K)` in `observe`,
  and add children's costs in the composite's `combine`:
  `summary(cost,K) :- K = #sum { C,I : child(I,summary(cost,C)) }.` Elements that become
  internal when ports are glued may count in the flattened `observe` but in no child's summary;
  add them in `combine` from the glued ports' states, or the refinement check fails.
- **Own facts of a composite.** Repeat the palette triangle in the composite's `facts` when they
  mention palette ports: `self` is checked on its own. When they mention ports of stubs, also
  write the element kinds, such as `node(at(o2,out)).`
- **Top-down design.** Declare stubs with exact contracts, compose them, check the composite
  (Verified, assuming stubs), then implement each stub and add `implement`.
- **Symmetry breaking in test generators** is ordinary ASP in `instances`. Fewer instances that
  differ only by renaming means more coverage per second.
- **A test family needs both answers.** `sample` draws near-identical instances and may contain
  no no-instance at all; the message then says "no no-instance among them, so the no direction
  was not exercised". Add small hand-written no-instances with a second test
  (`instances from …`), or write a generator that forces unsatisfiable cores.
- **Quantified problems.** Put each player's choices in its own block and everything that is
  determined by them in `check`. Keep the check free of choice rules when the last block is
  `forall`: then the shortcut decides that level in one call. A check with a choice (as in
  `qcnf2`, whose existential variables are chosen in the check) is correct too, and costs one
  call per answer set of the last block. Use `sat` for local lemmas about gadgets and `qsat`
  only for a lemma about the alternation itself.
- **Budgets.** Give the target a `fragment` without the budget constraint and a `summary(cost,…)`;
  write the budget with `out(budget(K))` and check it in `accept` over
  `child(I, summary(cost,C))`. An element shared by two children is counted by both summaries:
  write wanted or weighted elements inside one gadget, not with `out` on another gadget's port.
- **Naming instances.** Name placed instances after source elements (`v(X)`, `c(C)`): witness
  maps and failure reports refer to them.
- **Symptoms in tests.** "abstract and concrete answers differ": an interaction the interface
  atoms miss (see compositionality). "forward map not extendable": the map fixes a state the
  gadgets cannot complete; compare the derived atoms with the relation tables. "backward map not
  a solution": the target has solutions the map reads wrongly, often because a gadget is too
  permissive. "`rules` … has several answer sets": negation through recursion in `rules`.
- **Costs on shared elements.** Count in each gadget only what is its own:
  `summary(cost,K) :- K = #count { X : in(X), not port(X) }.` A port is shared, so nobody's
  summary counts it. Count glued ports where they become inner elements: in the composite's
  `combine` (`1,J : child(t, state(k(J),in))`), and in the reduction's `accept` for the ports
  that stay shared (`1,X,S : child(v(X), state(S,in))`). The refinement check and a test in mode
  `both` catch a count that is off.
- **Numeric reductions.** Give the gadget an integer parameter and use its name in a fact
  (`params { d = 1. }`, `dur(j, d).`); set it per placed instance with
  `param(j(X), d, W) :- weight(X,W).` Relations are computed per parameter tuple. A summary key
  may be a term, one per resource: `summary(load(M), L)`, bounded in `accept` by
  `:- out(deadline(D)), M = (m1;m2), #sum { L,I : child(I, summary(load(M),L)) } > D.`
- **Non-local targets** (Hamiltonian cycle, connectivity, reachability). No port state captures
  the global condition, and two gadgets sharing a port see different witness atoms at it, so
  abstract composition is unsound. Write a `fragment` that states what a solution looks like
  inside a piece (paths that enter and leave at ports and cover the inner nodes), write
  `observe` by hand (the witness has two `elem` arguments, L12), state the local lemmas of the
  proof as properties over witness atoms (`sat(next(in,a), not next(a,b), next(b,out))`), and
  give composites and tests `mode concrete.` The reduction then has no `accept` and only the
  concrete witness maps.
- **A port condition that depends on neighbours outside the gadget** (maximal independent
  set, dominating set: a node left out needs a chosen neighbour, which may lie in another
  gadget). Two rules follow. First, do not enforce the condition at ports in `fragment`: a
  gadget cannot see the port's other neighbours, so restrict the constraint to inner elements
  (`not port(X)` in its body) and keep the full constraint in `encoding`, which decides whole
  instances. Second, a port's `state` must be a function of the shared element's own witness
  atoms (chosen or not), because glued ports must agree on their state. "Left out and already
  dominated from inside" differs between two gadgets that share the port, so as a state it makes
  the abstract side reject correct combinations: the refinement check fails, or a test reports
  "abstract and concrete answers differ". State such lemmas as properties over witness atoms,
  and use `mode concrete.` for the composites and tests that depend on them, as for non-local
  targets above.
- **Exhaustive tiny families.** A generator whose answer sets are few (below `limit`) is run
  completely, and the status says "all the instances there are". One variable and three clauses
  give 512 formulas, 42 of them unsatisfiable: both answers, no sampling bias.
- **Rules in `facts`.** `node(v(1..n)).` and `edge(v(I),v(I+1)) :- I = 1..n-1.` are legal and
  good for regular structures. On the canvas such facts are read-only until they are
  materialised into ground facts.
- **Avoiding grounding blow-up.** Keep integer ranges small; use gadget parameters to test
  scaled-down values; watch the `timeMs` of relations.
- **Parsimonious gadgets.** A gadget with inner elements is parsimonious when each interface
  state has at most one extension: `forall A, B in {tt, ff}: count(state(a,A), state(b,B)) <= 1.`
  Define auxiliary variables (Tseitin style) rather than leave them free, and make sure the
  target has no element the source does not account for: an unused gadget port that is not
  glued is a free variable and doubles the count. Colourings count every permutation of the
  colours, so a reduction to colouring multiplies the count by 6 at best; check such a factor on
  the gadgets with `count(…)`.
- **Levin maps.** A total forward map must give every witness atom of the target, including the
  inner elements of gadgets. Compute them with helper predicates in `forward concrete`
  (`in(C,K,A,B)`, a lookup table per input state), as in `examples/sat3_to_col3_levin.gdg`.
- **Local optima as solutions (PLS).** Write the encoding so that a solution is a local
  optimum: compute the gain of each move with `#sum` (tuples `W,E` with a distinct second element
  per edge or clause) and forbid a positive gain. Model weighted edges as elements when gadgets
  may produce parallel edges: duplicate facts vanish when ports are glued, so two equal
  `edge(a,b,w)` facts would become one. Local optimality is global, so test in `mode concrete.`
  and report local quantities (a cut weight) as summaries for gadget properties.
- **Fixed and varying parts.** Put each part in its own predicates, and make a size bound of the
  varying part a fact of the fixed part (`dim(n)`), so that `depends … on dim.` can say what
  nu-comp reductions allow. Name fixed-part target elements after fixed-part data only.
  Generators should produce many instances per fixed part: `sample` with a small fixed part, or
  `limit 0` over a small space.
- **Not a functional gadget.** `or2` allows `out` to be true or false with one true input. An
  exact functional-OR contract is Refuted; the property `or2_iff` holds. State what the reduction
  needs, not more.

Common mistakes and their symptoms:

| Symptom                                                                         | Likely cause                                                                                                                     |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| The relation is empty                                                           | The gadget's facts are unsatisfiable, or `assuming` excludes everything                                                          |
| A port has no `state` atom in some rows                                         | The observe rules do not cover every value of that port                                                                          |
| L05 on a fact you meant                                                         | A typo in the predicate, or the predicate is in the witness signature                                                            |
| L01 on `state/2`                                                                | Interface atoms derived in `facts` instead of `observe`                                                                          |
| A clingo "unsafe variable" error                                                | A rule in `facts` or `observe` with a variable not bound in the body                                                             |
| An unbound-variable error in a property                                         | A formula variable used outside its quantifier                                                                                   |
| `unknown` with "more than … rows"                                               | The relation exceeds the table limit; restrict with `assuming`                                                                   |
| A composite's abstract relation is empty                                        | The own facts mention ports whose states `self` cannot define (a missing palette triangle, or a stub port without its kind fact) |
| Refinement fails on `summary` rows                                              | `combine` and `observe` compute the summary differently                                                                          |
| L06 on `parts` at ground time                                                   | The `parts` rules have no or several answer sets                                                                                 |
| `unknown` with "more than … solver calls (the limit for a quantified decision)" | Too many answer sets in the quantified blocks; shrink the instance or make the check deterministic                               |
| `qsat` gives an error on a composite or stub                                    | `qsat` needs facts: use mode `concrete` or `both`, or state the lemma on the concrete gadget                                     |
| A test on a quantified target fails L11                                         | It says `mode both` or `mode abstract`; remove the option                                                                        |

## 12. Version stamp

GadgetLab 0.1.0, project format 1, clingo-wasm 0.6.0 bundling clingo 5.8.1.
