# Scope of milestones 17 and 18

2026-11-28. Agreed with the author in an interview after milestone 16. The **(language)** items
were agreed as written; the spec records them.

## M17 — Gadget synthesis (priority 4 of FUTURE.md)

Decisions of the author:

1. **Scope:** gadget synthesis for any problem, concrete gadgets only (no composites).
2. **Target:** properties (with `sat`, `forced`, quantifiers, comparisons) and contracts of any
   mode, written `on` the synthesis block as if it were a gadget.
3. **Search space (language):** a new block,
   `synthesis <name> : <problem> { ports{} fixed{} inner A..B. use p, q. minimise elements, facts. }`.
4. **Method:** a counterexample-guided loop with clingo, with automatic symmetry breaking over
   inner elements; no multi-shot solving yet.
5. **Workflow:** explicit only (like tests): Run in the app or `gadgetlab synth`; a result is
   shown with its relation and inserted as a gadget block on request, where the ordinary checks
   verify it.
6. **Minimality:** sizes in increasing order; a result is the smallest within the schema, and
   "none within the bounds" is a definite answer.
7. **Acceptance:** rediscover the worked example's variable and OR gadgets over `col3`.
8. **Extras:** a gallery example (golden-tested, with the search results recorded), a guide
   page and the AI reference, progress and cancel in the app, JSON output for agents.
9. Bounds left out default to small values; results are cached by fingerprint.

## M18 — TikZ and LaTeX export (priority 6 of FUTURE.md)

Taken from FUTURE.md, as the author asked, with no language change:

- **Gadget figures as TikZ**, from the canvas layout (positions in `layout`, automatic layout
  otherwise) and the view's styles (shapes, fills, rings, bold, directed and undirected links),
  with ports marked; for concrete gadgets and instances, and a witness painted on request.
- **Relation tables and contracts as LaTeX tables** (`tabular`, one column per port and summary).
- **A summary of checked lemmas** as LaTeX: each property and contract with its status and what
  it means ("checked exhaustively"), each test with its instances ("tested on n instances"), in
  words that cannot be read as more than they are.
- In core (`texExport.ts`), with unit tests; in the app as export buttons; in the CLI as
  `gadgetlab tex <project.gdg> [<name> ...]`; a guide page and the AI reference part.
