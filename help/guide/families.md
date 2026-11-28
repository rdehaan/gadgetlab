# Families of instances

A test runs a reduction, or a problem's encoding, on a family of source instances. Writing a
good family by hand takes some ASP: an `instances { … }` program, symmetry breaking, sizes that
are small enough to run and large enough to matter. Generators make this a one-liner.

```gdg
generator tiny_formulas {
  instances {
    #const n = 2.  #const m = 2.
    var(x(1..n)).  clause(c(1..m)).
    1 { lit(C,I,X,S) : var(X), sign(S) } 1 :- clause(C), I = 1..3.
  }
}

test formulas on sat3_to_col3 {
  instances from tiny_formulas with n = 3.
  up to renaming.
  sample 50 seed 1.
}
```

## Generator blocks

A `generator` block holds one `instances { … }` program, exactly like a test's own. Its
`#const` lines are defaults. A test takes its instances from it with `instances from <name>.`
and passes other values with `with`, such as `with n = 4, m = 9.` (integers, separated by
commas). A generator has no problem of its own. Its facts are projected onto the instance
signature of the problem the test reads, and it sees that problem's sort facts, such as
`sign(pos)`. So one generator serves every problem with the same signature.

## The library's generators

`instances from std:gen_graph with n = 5.` takes a generator from the standard library. No
include line is needed: the file is loaded with the test. The library has generators for its
problems: random and planted 3-CNF formulas, CNF formulas, every graph or directed graph on n
nodes, graphs with a bound k, number lists and set systems. The table is on the
[library](library.md#instance-generators) page, and the library browser lists them under
**Instance generators**, with the line to copy.

Random families come from `sample N seed S.`, as for any generator. Random 3-CNF formulas with
a ratio of clauses to variables near 4.26 are the hard ones: about half of them are
satisfiable. That is why `std:gen_3cnf` defaults to 5 variables and 21 clauses:

```text
test random on sat3_to_col3 {
  instances from std:gen_3cnf with n = 4, m = 17.
  sample 40 seed 7.
  balance.
}
```

## Up to renaming

`up to renaming.` keeps one instance per class of instances that differ only in the names of
their elements. "Every graph on four nodes" is 64 graphs but only 11 up to isomorphism, so the
test runs on 11 instances and each one shows something new. A predicate that the problem's view
draws as an undirected link, such as `edge(X,Y)`, is read without its direction.

Core computes a canonical form for every instance. Elements are first grouped by colour
refinement, then every renaming within the groups is tried. The result is exact unless an
instance is so symmetric that more than 5040 renamings remain. The refined colouring then
stands in for the exact form, and the summary says so.

## Balanced families

`balance.` decides the source instances first, then keeps as many yes- as no-instances, as many
as the smaller side has, in family order. A family of all graphs on few nodes is mostly
yes-instances of 3-colouring. Without balancing, the no direction of the reduction is tested on
only a handful of instances. The summary reports how many instances were kept and dropped.

`balance` and `up to renaming` need a generated family. A test that lists `instance` blocks has
no family to balance (lint code [L21](lint.md#l21)).

## Seeing the family

Every test panel has **Preview the instances**. It generates the family, with the generator's
constants and `up to renaming`, and lists the first instances without running the test.
Choosing constants by looking at a few instances is faster than waiting for a test.

Next: [How much a test shows](evidence.md): coverage says which parts of the reduction a family
exercised.
