# Drawing a gadget

Open a concrete gadget or an instance, and the canvas appears above the text. It draws the
block's facts, and every edit you make on it becomes a small edit of the text.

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

gadget tri : col3 {
  ports { a. }
  facts { node(a;b;c). edge(a,b). edge(b,c). edge(a,c). }
  layout { pos(a,0,0). pos(b,80,0). pos(c,40,60). }
}
```

To build this gadget by drawing, start from `gadget tri : col3 { ports { } facts { } }`:

1. Pick the **node** tool and click three times. The elements are named `n1`, `n2`, `n3`.
2. Select `n1`, press **F2** and type `a`; rename the others to `b` and `c` the same way.
3. Pick the **edge** tool and drag from one element to another, three times.
4. Select `a` and press **P** to make it a port.

The relation table follows each step. The next page, [Properties and contracts](properties.md),
says how to state what the gadget should do.

## Tools

The tools come from the problem's [view](language.md#view): one per vertex kind and per link
kind, besides **Select** and **Pan**. The digit keys pick them: 1 is the first tool after Pan.

| To | Do this |
| --- | --- |
| Add an element | Vertex tool, then click empty space; or press Enter |
| Add a link | Link tool, then drag between two elements; or click one and then the other; or select two elements and press L |
| Add a hyperedge | Its tool, then click the members in argument order and press Enter |
| Give values | A link or attribute with value arguments asks for them in a small form |
| Select | Click; Shift+click adds; drag over empty space for a marquee; Ctrl+A selects all |
| Move | Drag the selection, or use the arrow keys (Shift for single steps) |
| Delete | Delete or Backspace |
| Rename | F2, or double-click the element |
| Toggle a port | P, the context menu (right-click), or the **port** box of the selected element |
| Duplicate, copy, paste | Ctrl+D, Ctrl+C, Ctrl+V; paste works between blocks of the same problem |
| Edit attributes | Select one element; its facts appear below the canvas, with buttons to add more |
| Zoom, pan, fit | Mouse wheel or + and -; the Pan tool or the middle button; F or **Fit** |
| Snap to the grid | The **snap** box: moved elements land on the grid |
| Arrange | With two or more elements selected: align, mirror, rotate |
| Lay out | **Auto layout** places every element and writes the positions |
| Undo, redo | Ctrl+Z, Ctrl+Shift+Z: one history for canvas and text |

Ports have a double outline and a bold name. An element drawn with a dashed outline has no
vertex fact of its own: it only occurs in other facts.

## How the canvas edits the text

The text is the source of truth, and the canvas follows fixed rules:

1. The canvas shows the ground facts of the `facts` block. Pools, intervals and rules all
   display.
2. Adding inserts one fact statement at the end of `facts`. Deleting removes one statement.
3. If a deleted or changed fact came from a pool or an interval, such as `node(a;b;c)`, that
   statement is first expanded into single facts.
4. A fact produced by a rule shows a lock (🔒) and cannot be edited. **Materialise** replaces
   the rules of the block with their ground facts.
5. Comments and the order of statements are kept.
6. Positions live in the `layout` block. Elements without a position are placed automatically,
   and that placement is not written until you move them or use **Auto layout**. Renaming an
   element updates its ports and its position.
7. While the text has a syntax error, the canvas keeps its last good state, shows a banner, and
   cannot be edited.

The canvas only ever writes to `facts`, `ports` and `layout`.

Selecting an element marks its facts in the text. Moving the text cursor into a fact selects
its elements on the canvas.

## The fact table

**Facts** switches to a table: one tab per predicate, one row per fact, with a typed cell per
argument, and a tab for the ports. It works for any signature, also for predicates that the
canvas cannot draw, such as facts without elements. It is fully usable from the keyboard: Tab
moves between cells, Enter commits a cell or adds the new row, and the up and down arrows move
between rows.

## The formula view

For a problem whose view has a `formula` line, such as the SAT problems of the standard library,
**Formula** is the first tab: clauses as rows of literal chips, variables grouped by predicate.
Solve colours the literals by the solution. Clicking a literal flips its sign, and buttons add or
remove literals, clauses and variables, each as one undoable text edit. See
[The standard library](library.md#the-formula-view).

## Witnesses

- **A relation row:** click ◉ in front of a row of the relation table. One witness of that
  interface state is painted on the canvas. The arrow keys, or ◀ and ▶ under the canvas, step
  through further witnesses.
- **A counterexample:** a failed property has a **Paint** button beside each witness. A failed
  contract has ◉ beside each state that is realisable but not allowed.
- **An instance:** **Solve** decides the instance with the problem's encoding and paints its
  solutions. For a problem with quantified blocks it shows the answer of the quantified solver
  and paints at most one choice of the first block; see [Quantified problems](quantified.md).

How a witness is painted comes from the view: a `fill` colours the element, `ring` and `bold`
mark it, and other witness atoms appear as labels. Any edit clears the painting.

## Explore

**Explore** is the interactive counterpart of properties, and is not saved in the file. Click
an element and pin one of its values, or exclude it. The canvas then shows, for every element,
what is still possible and what is forced:

- A forced value fills the element.
- Values that are possible but not forced show as small dots above it.

Port states such as `state(a,ff)` can be pinned too. If no solution satisfies the pins, the
status line says so. **Clear pins** starts again.

Explore works on every graph canvas, one at a time:

- A concrete gadget or an instance, as above.
- A composite, in its **Flattened** view: the pins are over the flattened elements, such as
  `col(at(o1,x),r)`, and over the composite's port states.
- Either side of the [reduction viewer](reductions.md#the-reduction-viewer): the source
  instance, or its image under the reduction.

Instances of [quantified problems](quantified.md) cannot be explored.
