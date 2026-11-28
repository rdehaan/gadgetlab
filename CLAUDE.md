# GadgetLab — notes for Claude Code

The specification is [`docs/SPEC.md`](docs/SPEC.md). It is the source of truth. Read it
whole before starting a milestone.

## How work proceeds

- The build ran in the nine milestones of spec §12 (M0 to M8), one per session. All nine are
  done; the notes in `docs/milestones/` say what each built, deferred and deviated from.
- Work after that has no milestone in the spec. Its scope is agreed with the user first, and it
  is numbered on: M9 closed the items that M5 to M8 left open; M10 added the colour theme, a
  documentation pass and usability fixes; M11 added three examples without tours;
  M12 added the guide's exercise, `help/guide/exercise.md`, whose solution is
  `examples/nae3_to_col3.gdg`: its code blocks are excerpts of that file; M13 added kinds of
  reductions beyond Karp (`expect parsimonious, levin, pls`, `witnesses all`, `depends`,
  `count(…)`), five examples and `help/guide/reduction-kinds.md`. M14 to M16 follow
  `docs/PLAN-M14-M16.md`: M14 added known answers (`expect yes|no|count N` in instances), a
  problem's `reference`, tests on a problem with sanity checks, and the problem wizard. M15
  added the standard library (`library/std/*.gdg`, included as `std:<name>`, each a golden test
  with its `.expected.json`), the library browser and the formula view. M16 added parameters
  (`parameter k.` or `parameter { param(N) :- … }`), the claims `parameter <= …` and
  `size [facts|elements] <= …` in reductions, the FPT growth warning and the grid view. M17 and
  M18 follow `docs/PLAN-M17-M18.md`: M17 added gadget synthesis (`synthesis` blocks, the
  counterexample-guided search, `gadgetlab synth`); M18 added write-ups in LaTeX (TikZ
  figures, relation tables, the summary of checked lemmas, `gadgetlab tex`). M19 was asked for
  by the author ahead of the rest: review notes, the loop of a proof sketch on paper, an AI's
  project with notes, and the author's answers (`%@` comments, the Notes tab, the hand-off,
  `gadgetlab notes`, `help/guide/review.md`). M20 added coverage of tests, shrinking of
  failing instances and explanations of false queries (FUTURE.md priority 7, without a
  language change; `gadgetlab shrink`, `gadgetlab explain`, `help/guide/evidence.md`). M21 to
  M24 follow `docs/PLAN-M21-M24.md`: M21 added generator blocks, `instances from <generator>
  with …` (also `std:gen_*`), `balance.` and `up to renaming.` (`help/guide/families.md`); M22
  the line diff since the hand-off, notes on line ranges (`%@ end #id`) and note markers on the
  canvas; M23 a guided tour for every gallery example; M24 the CLI's result cache on disk
  (`--no-cache`) and synthesis results kept in the browser. M25 was asked for by the author: the
  review loop with Claude Code, with the file going back and forth on disk (also from Firefox):
  **Save for Claude Code** and **Load the new version…** in the app, `gadgetlab take` and
  `gadgetlab init` (the skill `/gdg-review`), and the guide page `help/guide/claude-code.md`;
  also a status per sketch step, the evidence of failing checks in the hand-off, note markers
  in the reduction viewer, and starting a review from a sketch typed into the app.
- Start each session from the previous milestone's note in `docs/milestones/` (for example
  `M0.md`).
- Every milestone ends with a short written note in `docs/milestones/M<n>.md`. The note says what
  was built, what was deferred, and any deviation from the spec. It also records the deploy.

## Working rules (spec §12)

- Keep semantics out of the UI. If a behaviour matters for correctness, it lives in `core` and
  has a unit test.
- Treat the example projects as golden tests. Expected relation tables and statuses are checked
  in as `examples/<name>.expected.json`.
- Build `core` test-first, with the real solver in Node.
- Do not change the language surface defined in spec sections 3 to 7 without asking. Report
  ambiguities in the spec instead of resolving them silently.
- From milestone 3 onwards, every feature updates the user guide and the AI reference in `help/`.

## Commands

```bash
pnpm install          # dependencies; versions pinned in pnpm-lock.yaml
pnpm dev              # development server
pnpm test             # unit tests, real clingo in Node
pnpm typecheck        # tsc over every package
pnpm lint             # ESLint
pnpm build            # typecheck + production build into packages/ui/dist
pnpm e2e              # build + Playwright browser tests
pnpm serve            # build + serve at http://localhost:4173
pnpm cli check examples/<name>.gdg          # add --no-tests to leave the tests out, --no-cache to recompute
pnpm cli decide <file>.gdg                  # is each instance block a yes-instance?
pnpm cli new problem <name> --shape graph --witness subset   # the problem wizard
pnpm cli synth <file>.gdg [<synthesis> ...] [--json]   # run synthesis blocks
pnpm cli tex <file>.gdg [--out <dir>] [--no-tests]   # LaTeX write-up
pnpm cli notes <file>.gdg [--json] [--prompt] [--stamp]   # review notes and the hand-off
pnpm cli take <file>.gdg [--from <file|dir>]  # take the author's hand-off from the downloads folder
pnpm cli init <dir>                            # prepare a folder for Claude Code (/gdg-review)
pnpm cli shrink <file>.gdg <test> [--instance <n>] [--any]  # shrink a failing instance
pnpm cli explain <file>.gdg <gadget> --query "sat(…)"     # the facts that make a query false
pnpm gen-help        # rewrite the generated sections of help/*.md from core
pnpm gen-golden <name>    # write examples/<name>.expected.json (new examples only; std:<name> for the library)
pnpm release-archive      # build + release/gadgetlab-<version>.zip
pnpm --filter @gadgetlab/engine bench   # solver overhead in Node
```

Toolchain: Node 24 (`.nvmrc`) and pnpm (`packageManager` in `package.json`). If the shell
starts on an older Node, prefix commands with `source ~/.nvm/nvm.sh &&`.

## Architecture in brief (spec §9)

- `packages/engine`: `src/api.ts` is the `AspEngine` interface, and `core` imports only that
  file (`@gadgetlab/engine/api`). `ClingoEngine` wraps one clingo-wasm worker. `EnginePool`
  runs several of them. Use the `node` and `web` entry points to create engines.
- clingo-wasm 0.6.0 is patched (`patches/clingo-wasm@0.6.0.patch`) to export `./dist/*`. This
  lets each engine own its worker; see the comment at the top of `packages/engine/src/pool.ts`.
- `packages/core` receives an `AspEngine` by injection and never imports clingo.
- `packages/ui/src/wb/` is the workbench. Its store (`store.ts`) drives core's
  `CheckScheduler` on the engine pool; the UI holds no semantics of its own.
- `packages/ui/src/wb/canvas/` is the canvas and the fact table. They draw core's `Scene` and
  send core's edit operations (`editBlock` in `packages/core/src/edits.ts`), which turn into one
  text change applied through the editor. So canvas and text share CodeMirror's undo history,
  and the canvas never writes text itself.
- Composition lives in core: `parts.ts` (ground `parts`, the shared `ComposeContext`),
  `flatten.ts` (concrete side), `abstract.ts` (abstract program, the `self` child), `compose.ts`
  (the sides of a gadget of any variant, refinement), `implement.ts` (stubs taken on trust).
  The composite canvas draws `compositeView` and sends `editParts` operations.
- Reductions and tests live in core too: `reduction.ts` (ground `rules`, expansion, the
  contract-level program with `accept`), `testrun.ts` (instance families, the per-instance
  pipeline, summaries), `witnessmap.ts` (the four map checks), `reductionView.ts` (data of the
  reduction viewer). They reuse `parts.ts`, `flatten.ts` and `abstract.ts` through a host
  descriptor, so a reduction is flattened and joined exactly as a composite is.
- Quantified problems (spec §7) live in core's `quantified.ts`: `decideQuantified` is the nested
  solver with the shortcut, the memo and the call budget (`limits.quantifiedCalls`).
  `decideInstance` (`witness.ts`), the test pipeline and `qsat` in `property.ts` all go through
  it. Gadgets over a quantified problem use the flattened reading (`fragmentSubs`).
- `examples/lib/` holds library files that examples include; they are not examples themselves.
- `library/std/` is the standard library (M15). Core resolves `std:<name>` (`project.ts`); each
  host loads the text: the CLI from disk, the app from the bundle (`examples.ts`), tests through
  `diskLoader` in `test/helpers.ts`. `library.ts` gives the browser's data; `formulaView.ts` the
  formula view's scene and edits (the `formula` view line is parsed in `view.ts`). Golden files:
  `pnpm gen-golden std:<name>`; `test/library.test.ts` checks them.
- `examples/gallery.json` is the gallery, with a guided tour for some examples (`tour` may be
  left out: the start screen then offers only Open). Core's `gallery.ts`
  validates it and decides when a tour step is done; `gallery.test.ts` replays every tour.
- Sharing lives in core too: `share.ts` (the `#p=` codec and its limits) and `fragmentFile.ts`
  (fragment export and import with name clashes). The app's part is `packages/ui/src/wb/`:
  `includes.ts` (URL cache, folder, bundled library), `Share.tsx`, `Transfer.tsx`, `Tour.tsx`,
  and `Dialog.tsx` (the focus-trapping dialog every modal uses).
- `packages/ui/build/staticFiles.ts` is a Vite plugin: it publishes the raw help Markdown,
  `llms.txt` (text from core's `llms.ts`), the examples, and the service worker `sw.js` with
  the list of files to cache. Browser tests run on the production build, also as the unzipped
  release archive served by `python3 -m http.server` (Playwright project `archive`).
- The colour theme is `packages/ui/src/theme.ts`: Auto, Light or Dark, per browser, applied as
  `<html data-theme>`; `index.html` applies it before the first paint. Style sheets key dark
  tokens on `:root[data-theme='dark']`, never on the media query.
- Explore mode is core's `explore` (a block; a composite is explored on its flattened program)
  and `exploreFacts` (ground facts as an instance: the two sides of the reduction viewer). The
  canvas state holds one explored canvas at a time (`exploring` is its slot).
- The instance table of a test is filtered and sorted by core's `viewRows` (`rowsView.ts`).
- Trusted encodings (M14): `known.ts` (known answers, the reference program and its Lua table
  `instance`), `problemtest.ts` (tests on a problem and their sanity checks), `scaffold.ts`
  (the problem wizard; the app's `NewProblem.tsx` only collects options).
- Parameters (M16): `parameter.ts` (bounds, parameter values, the growth fit); `testrun.ts`
  checks the claims per instance; `gridView.ts` is the grid view's scene (`GridView.tsx` draws it).
- Synthesis (M17): `synth.ts` (the search loop, candidates, sizes, verification) and
  `synthRewrite.ts` (renaming predicates, query copies and kill copies of the encoding). `check`
  never runs a synthesis; the golden test does, and records results under `synthesis`. The app's
  panel is `Synthesis.tsx`.
- Write-ups (M18): `texExport.ts` (`sceneTikz`, `relationTex`, `lemmaSummaryTex`,
  `projectTex`); the app's buttons are in `Transfer.tsx`, gathered by `texExports.ts`.
- Review notes (M19): `notes.ts` parses the `%@` comments (sketch, rounds, threads, the
  `checked` stamp), computes their edits, the overview and the hand-off. Notes are left out of
  assembled programs and block fingerprints, so they never make a result stale. The app's part
  is `Notes.tsx` (the Notes tab and the hand-off dialog); the editor shades note lines. M22:
  `diff.ts` (the line diff), `noteMarkers` (elements a note's lines mention, drawn by
  `Canvas.tsx`), the handed-off text kept per project in IndexedDB (`persist.ts`). M25:
  `compareVersions` and `isCopyOf` (`notes.ts`) check a new version before it replaces the
  project; the app's `acceptNewVersion` (`Notes.tsx`) and the CLI's `take`
  (`packages/cli/src/review.ts`) use them. `init` writes the templates in
  `packages/cli/templates/`. Also M25: `stepStatuses` (a sketch step's status from its blocks;
  a reduction counts by its tests), `evidence.ts` (why a check fails, for the hand-off),
  `targetNoteMarkers` (note markers in the reduction viewer), `sketchSteps`/`sketchProject`
  (the app's **From a proof sketch…**, `SketchDialog`).
- Coverage and shrinking (M20): `coverage.ts` (rule probes, used relation rows, collected per
  test run in `testrun.ts`) and `shrink.ts` (delta debugging, family membership up to renaming).
  The app's parts are the Coverage section of `TestResults.tsx` and `Shrink.tsx`.
  `explain.ts` (M20) explains a false `sat` query or an unrealisable row by a minimal set of
  facts; the app's **why?** is `Why` in `Results.tsx`.
- Families (M21): generator blocks are resolved by `testGenerator` and run by
  `assembleGenerator`/`generateInstances` (`testrun.ts`); `balanceFamily`, `previewFamily`;
  `canonical.ts` is the canonical form for `up to renaming`. Library generators are
  `library/std/gen_*.gdg` (one generator each, no problem; `library.test.ts` skips them,
  `generators.test.ts` checks them). The app's part is `Families.tsx`.
- Kinds of reductions live in `testrun.ts` too: solution counts (`expect parsimonious`), the
  total forward map (`expect levin`, in `witnessmap.ts`), `expect pls`, and `checkDependencies`
  for a reduction's `depends` statements, run over the whole family after its instances.
- E2E tests place the editor cursor with the helpers of `packages/ui/e2e/editor.ts`, never with
  Home or End: the editor wraps lines, and where depends on the machine's fonts.
- A test fans out over the engine pool and streams rows through the scheduler
  (`ObjectState.progress`). Tests never run automatically. The example's test takes about a
  minute: pass `{ tests: false }` to `checkProject` (CLI: `--no-tests`) in checks that are not
  about it. Many core tests rewrite the worked example's text with `replace`; they rely on
  `test small` standing directly after the reduction, which is why `test tiny` comes last.
- `help/` holds the guide and the AI reference. They are bundled into the app and checked by
  `packages/core/test/docs.test.ts` (see `help/README.md`).
- Internal packages export their TypeScript sources directly. There is no per-package build:
  Vite, Vitest and tsx consume the `.ts` files.
