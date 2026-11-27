# Parameterised reductions and kernels

A W[1]-hardness proof or a kernel is a reduction with two extra claims: the image's parameter
is bounded in the source's parameter, and (for a kernel) the image's size is bounded in the
parameter alone. GadgetLab lets a problem name its parameter and a reduction state both claims,
and every test then checks them on every instance.

```gdg excerpt vc_kernel.gdg
  parameter <= k.
  size elements <= k*k + k.
```

## Declaring the parameter

A problem names its parameter in one of two ways:

- `parameter k.` names an instance predicate with one `int` argument: the parameter of an
  instance is K of its fact `k(K)`. This is how the library's `clique`, `mcclique`, `vc`,
  `indset` and `domset` do it.
- `parameter { … }` derives it from the instance: the sub-block must derive exactly one
  `param(N)`. Grid tiling's parameter is the size of the grid:

```gdg
problem gridtiling {
  instance { cell(elem). coord(elem, int, int). option(elem, int, int). }
  witness  { pick(elem, int, int). }
  parameter { param(K) :- K = #max { I : coord(_,I,_) ; J : coord(_,_,J) ; 0 }. }
  encoding {
    1 { pick(C,A,B) : option(C,A,B) } 1 :- cell(C).
    right(C,D) :- coord(C,I,J), coord(D,I,J+1).
    below(C,D) :- coord(C,I,J), coord(D,I+1,J).
    :- right(C,D), pick(C,A,_), pick(D,A2,_), A != A2.
    :- below(C,D), pick(C,_,B), pick(D,_,B2), B != B2.
  }
}
```

An instance without exactly one value is an error of the test that meets it. Lint code
[L18](lint.md#l18) catches a parameter that names no unary `int` predicate.

## Claims about the image

A reduction may hold two statements:

- `parameter <= <bound>.` The image's parameter is at most the bound. The target must declare
  a parameter.
- `size <= <bound>.`, `size facts <= <bound>.` or `size elements <= <bound>.` The image has at
  most that many facts (the default) or elements.

A bound is an integer expression over `k`, the source's parameter, and `n`, the source's size
in the claim's measure, with `+`, `-`, `*`, `/` (rounding down), `^` and parentheses: `k`,
`2^k`, `k*k + k`, `k*n`. A bound that uses `k` needs a parameter of the source (L18).

A test checks every claim on every instance it expands. An instance above a bound fails with
"parameter above its bound" or "size above its bound", and the message gives the value, the
bound and k. The summary counts, per claim, the instances checked and those over the bound. The
claims say nothing about running time: that stays in the proof, as for every kind of reduction.

What a claim does not check: that k' is computed from k alone. For a kernel it is not (the Buss
kernel's k' depends on how many nodes have high degree), so only the bound is checked. When the
image's parameter must be a function of k alone, add `depends k on k.` (see
[Kinds of reductions](reduction-kinds.md)).

## Growth in n, per value of k

When the source declares a parameter, a test also fits, for each value of k with at least
three different source sizes, the exponent e in "the image has about n^e elements" (least
squares on logarithms, n the source's elements). The summary lists the exponents as "Growth in
n". If the exponent grows with k (over three or more values of k, by at least 1 in all), the
test warns that the image looks like n^g(k), not f(k)·poly(n). This is evidence from small
instances, never a verdict: a family needs several sizes per value of k for the fit to mean
anything, such as the `size(3..7)` and `k(1..3)` of `vc_kernel_growth`.

## Patterns of W[1]-hardness proofs

Most W[1]-hardness proofs start from **multicoloured clique** (`std:mcclique`): k colour classes,
one node to choose from each, every pair adjacent. Its structure suggests two kinds of gadgets:

- **Selection gadgets**, one per colour class: they force one choice among the nodes of the
  class, and every gadget that needs the choice reads it from there. In grid tiling, row i is the
  selection gadget of colour i: all its cells agree on the first number.
- **Verification gadgets**, one per pair of classes: they allow exactly the adjacent pairs. In
  grid tiling, cell (i, j) allows the pairs (a, b) of adjacent nodes of colours i and j.
- **Consistency** between the two readings of one choice: grid tiling's diagonal cell (i, i)
  allows only (a, a), which ties the choice of row i to the choice of column i.

`mcclique_to_gridtiling.gdg` in the gallery is this reduction, after Marx. The image has k² cells,
so `size elements <= k*k.` holds, and `parameter <= k.` holds with k' = k. Its forward map
computes the whole tiling, so the test also runs with `expect levin`.

The grid is drawn by the **grid view**: a view line `grid coord(C,I,J).` names the predicate that
puts a cell at a row and a column; every other fact about the cell (for grid tiling, the allowed
pairs) is listed inside it, and a solution marks the pairs it picks. Instances of `std:gridtiling`
open in a **Grid** tab, and the reduction viewer draws an image of grid tiling as a grid.

## Kernels

A kernel is a reduction from a problem to itself whose image has size bounded in k alone.
`vc_kernel.gdg` is the Buss kernel for vertex cover:

1. A node of degree more than k is in every cover of size at most k: take it, remove it with its
   edges, and lower k by one (one round of the high-degree rule).
2. Remove isolated nodes.
3. Every remaining node has degree at most k, so k' nodes cover at most k'·k edges. With more
   edges left, output a fixed no-instance (`k(-1)`, which no cover meets).

The image then has at most k'·k edges and k' + k'·k ≤ k² + k nodes, which is the claim
`size elements <= k*k + k.`. Its test runs every graph on four nodes with k from 0 to 3. Without
the high-degree rule (and the size check that relies on it) the size bound fails at once. The
witness maps say why it is correct: a cover of the source, without the taken nodes, covers the
image; a cover of the image, with them, covers the source.

Next: [Quantified problems](quantified.md).
