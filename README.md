# GadgetLab

GadgetLab is a static browser app for designing reduction gadgets, checking their local
correctness exhaustively with [clingo](https://potassco.org/clingo/), and composing them into
nested designs and full reductions. Everything runs client-side: clingo runs as WebAssembly in
web workers, and there is no server.

**Status:** version 0.1.0: the nine milestones of the specification, and a tenth that closed
the items they left open. The browser
app edits `.gdg` projects as text and by drawing, in one undo history. It computes interface
relations and checks properties and contracts live, composes gadgets into composites with stubs
for top-down design, expands reductions, runs bounded end-to-end tests with witness maps, and
decides quantified problems with a nested solver. Projects are shared by link, include library
files, and work offline. A gallery of nine reductions, five of them with guided tours, and a Help area
holds a user guide and an AI reference. The command-line checker runs the same checks:
`pnpm cli check examples/sat3_to_col3.gdg`. The specification is in
[`docs/SPEC.md`](docs/SPEC.md), and each milestone note is in
[`docs/milestones/`](docs/milestones/).

**Live app:** _not deployed yet — see [Hosting your own copy](#hosting-your-own-copy)._

## The gallery

Every example opens by link, `<app>/?src=examples/<name>.gdg`; add `#tour` for its guided tour.

| Example                   | Shows                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `sat3_to_col3.gdg`        | 3-SAT to 3-colouring: the worked example, with a contract, a composite and witness maps                      |
| `sat3_to_vc.gdg`          | 3-SAT to Vertex Cover: a budget, a cost summary, a fragment encoding, combine rules, an accept block         |
| `partition_to_sched2.gdg` | Partition to two-machine scheduling: numeric parameters, `param/3`, the fact table                           |
| `sat3_to_hamcycle.gdg`    | 3-SAT to Hamiltonian Cycle: a non-local target, hand-written observe rules                                   |
| `qcnf2_to_colext2.gdg`    | For-all-exists 3-CNF to 2-colouring extension: quantified blocks, an included library file                   |
| `sat3_to_is.gdg`          | 3-SAT to Independent Set: conflict edges with `out/1`, the `self` child, and a deliberately broken reduction |
| `clique_to_mcclique.gdg`  | Clique to Multicoloured Clique: an fpt-reduction, with no gadgets                                            |
| `qbf_to_acol.gdg`         | QBF to the alternating colouring game: PSPACE-complete, game trees evaluated in a plain encoding             |
| `nae3_to_col3.gdg`        | NAE-3-SAT to 3-colouring: the solution of the guide's exercise                                               |

The last four have no tour: three are there to play with, and `nae3_to_col3.gdg` is the solution
of the guide's exercise, "A reduction from scratch".

For language models, the app publishes its AI reference raw at `<app>/ai-reference.md`, with
`<app>/llms.txt` linking to it, to the guide pages and to the examples. The sources are in
[`help/`](help/).

## Developing a reduction with Claude Code

You prove the reduction on paper; Claude Code builds and revises the project in a folder of
yours; you read and answer its review notes in the app. The file goes back and forth on disk,
also from Firefox.

```bash
pnpm install
pnpm cli init ~/reductions    # CLAUDE.md and the skill /gdg-review for that folder
cd ~/reductions && claude     # then: /gdg-review <your proof sketch>
```

Each round: in the app, **Notes → Hand off to the AI… → Save for Claude Code**; in Claude Code,
`/gdg-review`; back in the app, **Load the new version…**. The whole workflow is on the guide
page [Working with Claude Code](help/guide/claude-code.md).

## Running locally

You need Node 24 (the current LTS; see `.nvmrc`) and pnpm.

```bash
pnpm install
pnpm dev        # development server with hot reload
pnpm serve      # build, then serve the production version at http://localhost:4173
```

### Running a release without building

Every GitHub release attaches `gadgetlab-<version>.zip` holding the built site. Unzip it and
serve the folder with any static web server, for example:

```bash
cd gadgetlab-<version>
python3 -m http.server 8000      # then open http://localhost:8000/
# or
npx serve .
```

Opening `index.html` straight from disk does not work: browsers block workers and WebAssembly on
`file://` pages. The page says so and shows the command above.

The built site uses only relative paths, so it also works from any subdirectory of a web server.

## Commands

| Command                                 | What it does                                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                          | Install dependencies (versions pinned in `pnpm-lock.yaml`)                                                    |
| `pnpm dev`                              | Start the development server                                                                                  |
| `pnpm test`                             | Unit tests of every package, with the real clingo solver in Node                                              |
| `pnpm build`                            | Type-check every package and build the site into `packages/ui/dist`                                           |
| `pnpm e2e`                              | Build, then run the browser tests (Playwright, Chromium)                                                      |
| `pnpm serve`                            | Build and serve the production site at port 4173                                                              |
| `pnpm lint`                             | ESLint over the whole repository                                                                              |
| `pnpm typecheck`                        | `tsc` over every package                                                                                      |
| `pnpm check-examples`                   | The CLI over every example project; fails if any check fails                                                  |
| `pnpm cli check examples/<name>.gdg`    | The command-line checker: lint, relations, properties and contracts (`--only <name>`, `--json`, `--no-tests`) |
| `pnpm cli decide <file>.gdg`            | Is each `instance` block a yes-instance? Quantified problems go through the quantified solver                 |
| `pnpm gen-help`                         | Rewrite the generated sections of the help Markdown from core                                                 |
| `pnpm gen-golden <name>`                | Write `examples/<name>.expected.json` from a fresh check (for a new example)                                  |
| `pnpm release-archive`                  | Build, then write `release/gadgetlab-<version>.zip`                                                           |
| `pnpm --filter @gadgetlab/engine bench` | Measure the solver's per-call overhead in Node                                                                |

Before the first `pnpm e2e`, install the browser once with
`pnpm --filter @gadgetlab/ui exec playwright install chromium`.

## Repository layout

| Path              | Contents                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| `packages/core`   | Semantics: parsers, project model, lint, checks. DOM-free; depends only on the engine interface |
| `packages/engine` | clingo-wasm behind the `AspEngine` interface: timeouts, cancellation, instance pool             |
| `packages/ui`     | The browser workbench; a plain ASP playground is at `#playground`                               |
| `packages/cli`    | The `gadgetlab` command-line checker                                                            |
| `examples/`       | Example projects, also used as golden tests                                                     |
| `help/`           | Sources of the user guide and the AI reference                                                  |
| `docs/`           | The specification and the milestone notes                                                       |

## Hosting your own copy

1. Fork this repository on GitHub.
2. In the fork, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Push to the `main` branch. The CI workflow tests, builds and publishes the site.

To make a release, set the version in `packages/core/src/version.ts` and in the four
`package.json` files of `packages/`, and push the matching tag, such as `v0.1.0`. The release
workflow runs every check, including the gallery against the unzipped archive, and attaches
`gadgetlab-<version>.zip`. `pnpm release-archive` builds the same archive locally.

## Licence

MIT, for the tool and the example library. See [`LICENSE`](LICENSE).
The bundled fonts, Source Serif 4 and Source Code Pro, are under the SIL Open Font License;
see [`packages/ui/public/fonts-LICENSE.txt`](packages/ui/public/fonts-LICENSE.txt).
