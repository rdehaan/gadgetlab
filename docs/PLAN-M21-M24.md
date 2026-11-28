# Scope of milestones 21 to 24

2026-11-28. Agreed with the author after milestone 20, in two rounds of questions. The
**(language)** items were agreed as written; the spec records them.

## M21 — Generator families (FUTURE.md priority 7) (language)

1. **Generator blocks:** `generator <name> { instances { … } }`. The `#const` lines of its
   `instances` are defaults.
2. **Use in a test:** `instances from <generator> [with k = v, …].`, where `<generator>` is a
   generator block of the project or `std:<name>`, a library generator in
   `library/std/<name>.gdg`, loaded without an include line. Constants are passed as `-c`.
3. **Library generators:** random k-CNF near the threshold, planted (satisfiable) k-CNF, all
   graphs on n nodes, graphs with k, number lists, set systems; each a golden test.
4. **`balance.`:** decide the source instances first, then keep equal numbers of yes and no
   instances (as many as the smaller side has, within the limit), in family order; the
   summary says how many were dropped.
5. **`up to renaming.`:** keep one instance per class of instances equal up to a renaming of
   elements; core computes a canonical form (exact for small instances, with a limit).

## M22 — Review loop polish (deferred in M19)

A line diff of the AI's version against the handed-off one, review notes shown on the canvas
(markers on the elements a note's line mentions), and threads on a range of lines.

## M23 — Tours for the examples without one (FUTURE.md "Later: students")

## M24 — Performance (FUTURE.md "Later: performance")

Caching across sessions and cheaper solver calls where the engine allows it (multi-shot
solving where clingo-wasm supports it).
