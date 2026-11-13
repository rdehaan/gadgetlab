# Sharing and including files

A project is one text file, so it can live in a git repository, be attached to a paper, or be
pasted into an email. The app adds four conveniences around that file: a link that carries the
project, a link to a hosted file, library files that several projects include, and fragment
files for moving single blocks between projects.

## A link that carries the project

Press **Share** in the toolbar. The dialog shows a link such as

```text
https://example.org/gadgetlab/#p=eJx1kE1uwzAMhfc6BaF1...
```

The part after `p=` is the project text, compressed and encoded. Nothing is uploaded: the link
itself is the project. Whoever opens it gets a copy of their own, named `shared.gdg`, which is
saved in their browser like any other project. The address then loses its `p=` part, so
reloading the page restores their copy with the edits they made, not the link's text.

| Length of the data       | What the dialog does                                                          |
| ------------------------ | ----------------------------------------------------------------------------- |
| Up to 8,000 characters   | Shows the link                                                                |
| Above 8,000 characters   | Shows the link with a warning: some mail and chat programs cut long links off |
| Above 100,000 characters | Shows no link. Host the file instead (next section)                           |

The worked example needs about 2,000 characters.

A link carries the project file only. Files that the project includes by `https` URL are
fetched again by whoever opens the link. Files that it includes by a relative path do not
travel, and the dialog names them.

## A link to a hosted file

The query parameter `src` names a file to load:

```text
https://example.org/gadgetlab/?src=https://raw.githubusercontent.com/you/repo/main/vc.gdg
```

The app fetches the file in the browser and opens it. The URL must use `https`, and its server
must allow other sites to read it; raw files of public GitHub repositories do. A relative `src`
is read from the app's own site, which is how the gallery examples are linked:

```text
https://example.org/gadgetlab/?src=examples/sat3_to_vc.gdg
https://example.org/gadgetlab/?src=examples/sat3_to_vc.gdg#tour
```

The second link also starts the example's guided tour. As with `p=`, the `src` part leaves the
address once the file is open. Each gallery card on the start screen has a **copy link** button.

Both kinds of link combine with `help`, for example `#p=…&help=guide/compose`.

## Library files

A project can include other files, directly after the version line:

```text
gadgetlab 1
include "https://example.org/lib/col3-gadgets.gdg".
include "lib/sat.gdg".
```

The blocks of an included file are **read-only** and share the project's one namespace, so a
name used twice is an error. Includes may nest, and each file is loaded once. This is how a
group shares problem definitions and standard gadgets.

Where an include is read from:

| Include                                     | In the app                                                          | In the command-line checker                    |
| ------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------- |
| An `https` URL                              | Fetched once, then kept in the browser's storage                    | Fetched on every run                           |
| A relative path, project opened by `?src=`  | Resolved against the project's URL, fetched once and kept           | —                                              |
| A relative path, project opened from a file | Read from the folder you choose with **Choose the project folder…** | Read from disk, relative to the including file |
| A relative path, otherwise                  | Resolved only for the library files of the bundled examples         | —                                              |

The **Included files** list under the project tree shows every included file with a lock mark,
where it came from, and when it was fetched. A fetched file does not change under you: the copy
in the browser is used until you press **refresh**, also when the file on the server has
changed, and also when you are offline. A refresh that fails keeps the old copy.

Check results follow the included text: every fingerprint covers it, so a refreshed library
marks exactly the results that depend on a changed block as Stale. No lock file is needed.

Choosing a folder needs a browser with the File System Access API (Chrome and Edge). In other
browsers, include by URL.

## Fragment files

A fragment is an ordinary `.gdg` file that holds one problem, one instance, or one gadget. A
gadget takes its properties and contracts along. Press **Export** in the toolbar:

- **Download the project file** saves the whole project.
- **Export … as a fragment** saves the block of the active tab, with the comment lines directly
  above it, as `<name>.gdg`.
- **Import a fragment file…** adds the blocks of a fragment at the end of the project.

A fragment does not contain what its block depends on. A gadget's problem, and the children of
a composite, must exist in the project that imports it; if they do not, the usual lint errors
say what is missing.

If a name of the fragment is already taken, the import asks for another name per block, or
leaves the block out. Renaming a gadget also renames it in the headers of its properties and
contracts. An import is one step of the undo history.

The checks of an object are exported separately, as `.lp` files for native clingo: see
[The workbench](workbench.md) and [Command line](cli.md).

## Offline use, and running your own copy

After the first visit the app works without a network: a service worker keeps the app, the
solver, the help pages and the examples in the browser. Projects, check results and fetched
library files are stored in the browser as well. Browsers allow this on `https` sites and on
`localhost`.

The app is a folder of static files. Every release has an archive `gadgetlab-<version>.zip`;
unzip it and serve the folder with any static server, for example:

```bash
python3 -m http.server 8000
```

Opening `index.html` directly from the file system does not work, because browsers do not run
workers or WebAssembly from `file://` pages. The page says so.

The app makes no network request other than the ones on this page: a `src` link, and library
files included by URL.

## For language models

The AI reference is one self-contained Markdown page. The app publishes it raw at
`ai-reference.md`, beside a file `llms.txt` that links to it, to every guide page (`guide/*.md`)
and to the examples (`examples/*.gdg`). The **AI reference** tab of the Help area has buttons to
copy the page, to download it, and to copy it together with the current project.

Next: [The example gallery](examples.md).
