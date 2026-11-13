# Help sources

The Markdown sources of the in-app Help area (spec §8). They are bundled into the app and work
offline.

- [`guide/`](guide/): the user guide, one page per file. The sidebar order is `GUIDE_ORDER` in
  `packages/core/src/llms.ts`, which must list every page.
- [`ai-reference.md`](ai-reference.md): the AI reference, one self-contained page.

## Rules

- **Generated sections** sit between `<!-- generated:<id> -->` and `<!-- /generated -->`. They
  are written by `pnpm gen-help` from the definitions in core (`packages/core/src/docgen.ts`):
  sub-blocks, reserved names, lint codes, limits, statuses, the CLI JSON schema, the assembled
  program of `or2`, and the worked example. Never edit them by hand.
- **Code blocks** always carry a language tag. A `gdg` block must parse and pass lint. A block
  that does not start with `gadgetlab 1` is a fragment: it is checked after the worked example,
  with example blocks of the same name replaced. A `gdg check` block is a whole project that is
  also checked, and its last line `% expect: name=status …` gives the expected statuses. A
  `gdg lint L05` block must produce lint code L05. A `gdg excerpt sat3_to_vc.gdg` block must
  occur verbatim in that example project, which the golden tests check.
- **Lint codes** have a heading `### L05` in `guide/lint.md` and in the AI reference, which
  diagnostics link to.
- **Hover summaries** in the editor are the first paragraph under each heading of the form
  ``### `keyword` `` in `guide/language.md`.
- The AI reference stays below 25,000 words.
- Both the guide and the AI reference mention every block kind, sub-block, reserved name and
  lint code.
- The build publishes the AI reference, the guide pages and `llms.txt` raw at the app's root
  (`packages/ui/build/staticFiles.ts`).

`packages/core/test/docs.test.ts` enforces all of this in `pnpm test`.
