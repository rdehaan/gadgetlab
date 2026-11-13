# GadgetLab

GadgetLab is a static browser app for designing reduction gadgets, checking their local
correctness exhaustively with [clingo](https://potassco.org/clingo/), and composing them into
nested designs and full reductions. Everything runs client-side: clingo runs as WebAssembly in
web workers, and there is no server.

**Status:** milestone 7 of 8, quantified problems. The browser app edits `.gdg`
projects as text and by drawing: a graph canvas and a fact table show the facts of a gadget or
an instance, and every edit on them becomes a small edit of the text, in one undo history. It
computes relations and checks properties and contracts live, paints witnesses on the canvas,
and has an explore mode. It composes gadgets into composites, with stubs for top-down design,
and compares their abstract and concrete readings. It expands reductions, runs bounded
end-to-end tests of them with witness maps, and shows a source instance beside its image in a
reduction viewer. Problems above NP can be written with quantified blocks, and their instances
are decided by a quantified solver. It saves projects in the browser, opens and saves files, and has a
Help area with a user guide and an AI reference. The command-line checker runs the same checks:
`pnpm cli check examples/sat3_to_col3.gdg`. The specification is in
[`docs/SPEC.md`](docs/SPEC.md), and each milestone note is in
[`docs/milestones/`](docs/milestones/).

**Live app:** _not deployed yet — see [Hosting your own copy](#hosting-your-own-copy)._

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

| Command | What it does |
| --- | --- |
| `pnpm install` | Install dependencies (versions pinned in `pnpm-lock.yaml`) |
| `pnpm dev` | Start the development server |
| `pnpm test` | Unit tests of every package, with the real clingo solver in Node |
| `pnpm build` | Type-check every package and build the site into `packages/ui/dist` |
| `pnpm e2e` | Build, then run the browser tests (Playwright, Chromium) |
| `pnpm serve` | Build and serve the production site at port 4173 |
| `pnpm lint` | ESLint over the whole repository |
| `pnpm cli check examples/<name>.gdg` | The command-line checker: lint, relations, properties and contracts (`--only <name>`, `--json`) |
| `pnpm cli decide <file>.gdg` | Is each `instance` block a yes-instance? Quantified problems go through the quantified solver |
| `pnpm gen-help` | Rewrite the generated sections of the help Markdown from core |
| `pnpm --filter @gadgetlab/engine bench` | Measure the solver's per-call overhead in Node |

Before the first `pnpm e2e`, install the browser once with
`pnpm --filter @gadgetlab/ui exec playwright install chromium`.

## Repository layout

| Path | Contents |
| --- | --- |
| `packages/core` | Semantics: parsers, project model, lint, checks. DOM-free; depends only on the engine interface |
| `packages/engine` | clingo-wasm behind the `AspEngine` interface: timeouts, cancellation, instance pool |
| `packages/ui` | The browser workbench; the milestone-0 ASP playground is at `#playground` |
| `packages/cli` | The `gadgetlab` command-line checker |
| `examples/` | Example projects, also used as golden tests |
| `help/` | Sources of the user guide and the AI reference |
| `docs/` | The specification and the milestone notes |

## Hosting your own copy

1. Fork this repository on GitHub.
2. In the fork, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Push to the `main` branch. The CI workflow tests, builds and publishes the site.

To make a release archive, push a tag such as `v0.1.0`.

## Licence

MIT, for the tool and the example library. See [`LICENSE`](LICENSE).
