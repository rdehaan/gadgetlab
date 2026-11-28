# Language reference

A project is one UTF-8 text file with the extension `.gdg`. It is made of top-level blocks;
the bodies of most sub-blocks are plain clingo. The layer around clingo is small: block headers,
sort and signature declarations, a formula syntax for properties, and a few reserved predicates.

```text
gadgetlab 1                          % format version, first line
include "<https url or relative path>".

problem  <name> { sorts{}? instance{} witness{}
                  ( encoding{} | (exists{} | forall{})+ check{} )
                  fragment{}? observe{}? view{}? }
instance <name> : <problem> { facts{} layout{}? }
gadget   <name> : <problem> { params{}? ports{} facts{} observe{}? layout{}? }
gadget   <name> : <problem> composite { params{}? ports{} parts{} facts{}? observe{}? combine{}?
                                        layout{}? [mode both|abstract|concrete.] }
gadget   <name> : <problem> stub { ports{} }
contract <name> on <gadget> exact|sound|complete { assuming{}? ( spec{} | table{} ) }
property <name> on <gadget> [for <param> in <domain>, ...] { assuming{}? <formula>. }
implement <stub> by <gadget> [with <stub port> -> <gadget port>, ...].
reduction <name> : <problem> -> <problem> { rules{} accept{}?
                                            [forward concrete{}] [forward abstract{}]
                                            [backward concrete{}] [backward abstract{}] }
test     <name> on <reduction> { ( instances{} | instances from <name>, ... . ) <option>. ... }
```

## Lexical rules

- **Comments** are clingo's own: `%` to the end of the line, and `%* … *%`. They are allowed
  everywhere, also between blocks.
- **Block names** match `[a-z][A-Za-z0-9_]*` and are unique across the whole project, whatever
  the kind of block.
- **Order.** Top-level blocks may appear in any order, and may refer to blocks further down.
- **Sub-blocks** appear at most once each, in any order. The exceptions are `exists` and
  `forall`, whose order is the quantifier prefix, and the four witness-map blocks.
- A sub-block body ends at its matching `}`. Matching skips clingo strings, comments and
  `#script … #end.` sections.
- **Layer statements** end with a full stop: `include`, `implement`, `mode`, test options, and
  property formulas.
- **Element and port names** are ground clingo terms: constants, integers and function terms such
  as `in(1)`. Strings are not allowed.
- **Version.** The first line `gadgetlab 1` is required. Comments and blank lines may come
  before it.

## Blocks

### `problem`

A problem declares sorts, an instance signature and a witness signature, and gives a clingo
encoding: an instance is a yes-instance if and only if the encoding with its facts has an answer
set. It may add a fragment encoding for gadgets, a `reference` decider, default observe rules
and a view. `parameter k.` or a `parameter { … }` sub-block names its parameter. See
[Writing a problem you can trust](trust.md) and
[Parameterised reductions and kernels](parameterised.md).

### `instance`

A named, closed set of facts over a problem's instance signature, in a `facts` sub-block.
Instances are drawn and solved on the canvas, fed to a reduction in the reduction viewer, and
named by tests with `instances from`. An instance may state its known answer with
`expect yes.`, `expect no.` and `expect count N.`; it is then checked on every edit, like a
property. See [Writing a reduction and a test](reductions.md) and
[Writing a problem you can trust](trust.md).

### `gadget`

A gadget over a problem has ports, facts and optional observe rules. Its interface relation is
the set of interface states (`state/2` and `summary/2` atoms) over all answer sets of the
problem's fragment encoding together with its facts, its port facts and the observe rules.

### `composite`

A gadget built from instances of other gadgets, placed and glued in a `parts` sub-block, with
optional own `facts`, `observe` and `combine` rules and a `mode` statement. It has an abstract
relation (its children's relations, joined) and a concrete one (its flattened facts); in
`mode both.` they are compared by the refinement check. See
[Composing gadgets and using stubs](compose.md).

### `stub`

A gadget with ports and exactly one `exact` contract but no body, for top-down design. Its
relation is its contract's. Results that rely on an unimplemented stub are "Verified, assuming
stubs".

### `contract`

A specification of a gadget's interface relation, by a `spec` program or an explicit `table`,
with the mode `exact` (R = S), `sound` (R ⊆ S) or `complete` (R ⊇ S). See
[Properties and contracts](properties.md).

### `property`

A closed formula about a gadget, built from finite quantifiers and the queries `sat` and
`forced`, and checked exhaustively. A `for` clause sweeps gadget parameters. See
[Properties and contracts](properties.md).

### `implement`

`implement <stub> by <gadget> [with <stub port> -> <gadget port>, …].` states that a gadget
implements a stub. The check: the gadget's relation, with its ports renamed to the stub's, equals
the stub's exact contract, both under the contract's `assuming`. Ports not named in `with` keep
their names, and the two port sets must match. In reports and tabs the statement is called
`<stub> by <gadget>`.

### `reduction`

A deterministic clingo program that maps a source instance to gadget placements, glue and extra
facts, with optional witness maps. Its `rules` block derives `place/2`, `glue/2`, `param/3` and
`out/1` from a source instance, and must have exactly one answer set. A reduction is checked by
its tests. Statements `depends T1, … on S1, ….` declare that the image over the target predicates
Ti depends only on the source over the predicates Si; every test checks them. See
[Writing a reduction and a test](reductions.md), [Writing witness maps](witness-maps.md) and
[Kinds of reductions](reduction-kinds.md). The claims `parameter <= <bound>.` and
`size [facts|elements] <= <bound>.`, with bounds over `k` and `n`, are checked by every test;
see [Parameterised reductions and kernels](parameterised.md).

### `test`

A bounded end-to-end test of a reduction, or of a problem's encoding against its `reference`
(`test <name> on <problem>`), over a family of instances, given by an
`instances` generator or by `instances from` (instance blocks, or a generator block with
`with` constants). Its options are `limit`, `sample … seed …`, `timeout`, `expect`, `mode`,
`witnesses`, `balance` and `up to renaming`. `expect` takes a direction and any of
`parsimonious`, `levin` and `pls`, separated by commas; `witnesses all.` tries every witness. A
passing test reads "Tested (n instances)": it is evidence, not proof. See
[Writing a reduction and a test](reductions.md), [Kinds of reductions](reduction-kinds.md) and
[Writing a problem you can trust](trust.md).

### `synthesis`

A search space of concrete gadgets over a problem: `ports`, optional `fixed` facts, and the
statements `inner A..B.`, `use p, q.`, `ints A..B.`, `facts N.` and `minimise elements, facts.`.
The properties and contracts written `on` it are its target; running it finds the smallest gadget
within the space that meets them, or proves there is none. See
[Finding gadgets automatically](synthesis.md).

### `generator`

A family of instances, `generator <name> { instances { … } }`, for tests to use with
`instances from <name> with c = v, … .`. Its `#const` lines are defaults. The standard library
has generators such as `std:gen_3cnf` and `std:gen_graph`, used without an include line. See
[Families of instances](families.md).

### `include`

`include "lib.gdg".` loads the blocks of another file, read-only. Includes come directly after
the version line. An `https` URL works everywhere. A relative path resolves against the
including file: on disk in the command-line checker, and in the app against the URL or the
folder the project came from. `include "std:sat3".` loads a problem of the bundled standard
library, offline. See [Sharing and including files](sharing.md) and
[The standard library](library.md).

## Sub-blocks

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

### `sorts`

Declares finite value sorts, such as `color = {r, g, b}.`. The tool injects one fact per value,
such as `color(r).`, into every program of the problem.

### `witness`

The witness signature: the predicates that carry a solution, such as `col(elem, color).`. The
same sub-block name `instance` holds the instance signature, such as `edge(elem, elem).`.
Argument sorts are `elem`, `int` or a declared sort.

### `encoding`

Any clingo program that decides the problem. It must not contain `#show`: the tool controls the
projection.

### `fragment`

The encoding used for gadgets, when the full encoding has global constraints (a budget,
connectivity) that only make sense on a whole instance. It defaults to the encoding.

### `parameter`

The parameter of a problem, derived from the instance: a clingo program that derives exactly one
`param(N)`. For a parameter that is an instance fact, write the statement `parameter k.` instead.
See [Parameterised reductions and kernels](parameterised.md).

### `reference`

A second, independent decider of a problem, for tests on the problem: plain clingo, which may
call Lua functions. It sees the sort facts and the instance facts; when it holds a Lua script,
a Lua table `instance` maps every instance predicate to its facts. See
[Writing a problem you can trust](trust.md).

### `exists`

A quantified block of a problem without an `encoding`: "for some answer set of this block".
The blocks are read in the order written, and each sees the instance and the atoms of the
earlier blocks. Gadgets over such a problem use the flattened reading. See
[Quantified problems](quantified.md).

### `forall`

A universally quantified block of a problem without an `encoding`: "for every answer set of
this block". See `exists`.

### `check`

The final block of a quantified problem: a program that must have an answer set, given the
instance and the answer sets chosen in the quantified blocks.

### `observe`

Rules with heads `state/2` or `summary/2` that derive the interface from the witness, the
instance facts and `port/1`. When neither the gadget nor its problem has one, the tool writes
`state(P, w(V1, …, Vn)) :- port(P), w(P, V1, …, Vn).` for each witness predicate `w` with
exactly one `elem` argument. When both have one, both are used.

### `view`

Drawing declarations for the canvas: how facts and witnesses of the problem are drawn. They
never affect the semantics, and every line is optional.

```gdg
gadgetlab 1

problem sched {
  sorts    { machine = {m1, m2}. }
  instance { job(elem). stage(elem). prec(elem, elem). dur(elem, int). uses(elem, int, elem). }
  witness  { on(elem, machine). first(elem). before(elem, elem). }
  encoding { 1 { on(J,M) : machine(M) } 1 :- job(J). }
  view {
    vertex job(X)      shape circle.
    vertex stage(X)    shape square.
    link   prec(X,Y)   directed.
    link   uses(J,N,S) from J to S label (N).
    attr   dur(X,D)    label "d=" D.
    paint  on(X,M)     fill M palette { m1: orange. m2: #3b7dd8. }.
    paint  first(X)    ring.
    paint  before(X,Y) bold.
  }
}
```

| Line                                              | Draws                                                                                                                                   |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `vertex p(X) [shape S].`                          | A kind of element, with its own tool. `p` has exactly one `elem` argument. Shapes: `circle`, `square`, `diamond`, `triangle`, `hexagon` |
| `link p(X,Y) [undirected \| directed] [label …].` | A line between the two `elem` arguments; directed by default                                                                            |
| `link p(…) from X to Y [label …].`                | The same, for a predicate with more arguments: names the two ends                                                                       |
| `attr p(X,…) [label …].`                          | Text beside the element `X`                                                                                                             |
| `paint p(X,V) fill V [palette { v: colour. … }].` | Colours the element by the value `V`. Without a palette, the values of the sort get default colours                                     |
| `paint p(X) ring.` and `paint p(X) bold.`         | Marks the element. With two `elem` arguments, `paint` marks the line between them                                                       |

A label is a list of strings and variables, such as `"d=" D`, or `(I,S)` for the values
separated by commas. Colours are `red`, `green`, `blue`, `yellow`, `orange`, `purple`, `pink`,
`cyan`, `teal`, `brown`, `grey`, `black`, `white`, or a hex colour such as `#a0c4ff`.

A predicate without a line gets a default from its signature:

- A unary `elem` predicate is a vertex kind.
- A predicate with exactly two `elem` arguments is a directed link, labelled with its other
  arguments.
- A predicate with one `elem` argument and other arguments is an attribute.
- A predicate with three or more `elem` arguments is a hyperedge: a small node linked to its
  members in argument order.
- A predicate without `elem` arguments is shown in the fact table only.
- Witness predicates are drawn as an overlay: a unary one as a ring, one with a single value
  of a declared sort as a fill, one with two `elem` arguments as a bold line.

A line `formula clause(C) lit(C,I,X,S) var(X) pos neg.` declares the formula view: the clause
predicate, the literal predicate (with the clause, the variable and the sign, and optionally a
position), one or more variable predicates (one group each, such as the quantifier blocks), and
the two sign values. The canvas then offers a **Formula** tab. See
[The standard library](library.md#the-formula-view).

A line `grid coord(C,I,J).` declares the grid view: the predicate that puts the element C in row
I and column J. Every other fact about a cell is listed inside it, and a solution marks its
picks. See [Parameterised reductions and kernels](parameterised.md).

A mistake in a view line is a warning. The line is ignored and the default applies.

### `params`

Integer parameters of a gadget with their defaults, such as `n = 3.`. They are passed as
`-c name=value` when the gadget's facts and observe rules are grounded.

### `ports`

The ports of a gadget, as ground terms such as `a. b. in(1).`. They become `port/1` facts.

### `facts`

The facts of a gadget or instance. Normally ground facts, with pools (`node(a;b)`) and intervals
(`node(m(1..3))`); rules are legal, and their meaning is clingo's. In a composite, `at(I, P)`
names port `P` of child `I`, a composite port name stands for itself, and any other constant is
a new element of the composite.

### `parts`

The structure of a composite: a clingo program with exactly one answer set, deriving
`place(G, I)`, `glue((I1,P1), (I2,P2))`, `expose((I,P), Q)` and `param(I, K, V)`. The
composite's parameters are passed to it as constants. The instance name `self` is reserved.

### `combine`

Rules over `child(I, A)` atoms that combine the summaries of a composite's children in its
abstract relation, such as `summary(cost,K) :- K = #sum { C,I : child(I,summary(cost,C)) }.`
Port states need no rules: they are inherited through `expose`.

### `layout`

Canvas positions, such as `pos(a, 40, 120).`: one `pos(Element, X, Y)` fact per element, with
integer coordinates and `Y` growing downwards. Written by the canvas; never affects semantics,
and is not part of any fingerprint. Elements without a position are placed automatically.

### `assuming`

Integrity constraints over interface atoms that restrict the solutions considered, in a
property or a contract. In a contract they restrict both the relation and the specification.

### `spec`

A clingo program whose answer sets, projected onto `state/2` and `summary/2`, are the allowed
interface states of a contract. Sort facts and the gadget's `port/1` facts are added.

### `table`

An explicit list of interface states: one per statement, as ground interface atoms separated by
whitespace and ended by a full stop. `empty.` is the state with no atoms.

### `rules`

The program of a reduction: it sees the source instance and derives `place/2`, `glue/2`,
`param/3` and `out/1`.

### `accept`

Global constraints over `child/2` atoms for abstract test mode, such as a budget.

### `forward concrete`

A forward witness map over witness atoms: derives `wit(A)` and `nowit(A)`.

### `forward abstract`

A forward witness map over interface states: derives `st(I, A)` and `nost(I, A)`.

### `backward concrete`

A backward witness map: from the target witness (`wit/1`, `rep/2`) to source witness atoms.

### `backward abstract`

A backward witness map: from chosen interface states (`st/2`) to source witness atoms.

### `fixed`

The facts every candidate of a synthesis has, such as the palette triangle and the node facts of
the ports. See [Finding gadgets automatically](synthesis.md).

### `instances`

A test's generator: a clingo program whose answer sets, projected onto the source signature, are
the source instances.

### `mode`

`mode both.`, `mode abstract.` or `mode concrete.` in a composite or a test: how it is evaluated.
For a composite, `both` (the default) computes the abstract and the concrete relation and runs
the refinement check; `abstract` and `concrete` compute one of them.

## Reserved names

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

## Program assembly

Every check assembles one clingo program from these parts, in this order: sort facts,
`#defined` lines for the problem's instance predicates, the
fragment encoding (or the encoding), the gadget's facts, `port/1` facts, observe rules, the
`assuming` constraints or query constraints, and `#show` lines for `state/2` and `summary/2`. The
assembler keeps a source map, so clingo's errors and warnings appear at your own line and
column. **Show program** in the results panel displays the assembled text.

## Lua scripts

`#script (lua) … #end.` sections are allowed in any clingo body, and their functions are called
with `@name(…)`. A script must not define `main`, and its functions must be deterministic.
Python scripts are not available in the browser.
