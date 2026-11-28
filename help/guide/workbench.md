# The workbench

## Editing

The editor holds the whole project file. Edits are checked as you type: after a 300 ms pause
the project is parsed and linted, every result is compared with its fingerprint, and the
checks of the active object run.

- **Highlighting** covers the block layer, clingo bodies and property formulas.
- **Diagnostics** from lint and clingo are underlined at your own line and column, with a mark
  in the gutter. Hover for the message; a lint code links to its entry in
  [Lint codes](lint.md). Clingo messages come from the assembled program and are mapped back.
- **Completion** (Ctrl+Space) offers block keywords at the top level, sub-block names first
  inside a block, and inside a body the predicates of the signature, reserved names, port names and,
  in `parts` and `rules`, gadget names.
- **Hover** over a block keyword or sub-block name for a one-paragraph summary.
- **Undo and redo** cover every edit, including Freeze as contract and every edit made on the
  canvas: there is one history.

## Canvas

A concrete gadget or an instance opens with its canvas above the text; drag the bar between
them to resize. The canvas draws the facts and edits the text for you, and **Facts** switches to
a table of the same facts. See [Drawing a gadget](canvas.md).

An instance of a problem with quantified blocks has no single solution to browse. **Solve**
shows the answer of the quantified solver and paints, where there is one, the choice of the
first block that decided it. See [Quantified problems](quantified.md).

A composite opens with its boxes: child instances, their pins, glue and exposures. **Flattened**
shows the flattened structure instead. A stub shows its ports. See
[Composing gadgets and using stubs](compose.md).

## Tabs and the project tree

The project tree lists every block, with properties and contracts nested under their gadget, and
a status mark on each: ✓ Verified, ✗ Refuted, ● relation computed, ○ Stale or not run yet,
? Unknown, ✓* Verified, assuming stubs, ! error, ⊘ blocked, – not checked, T Tested (a bounded
test passed; the tab states the number of instances). A turning ring marks a check that is
running; in the results panel its badge says **Running**, with the instances done for a test,
or **Queued**. A check that has never run reads **Not run** rather than Stale.

Clicking an item opens its tab and moves the editor to the block. Moving the cursor into a block
also selects its object, in a preview tab (shown in italics) that the next cursor move
replaces. The active block is shaded in the editor.

## Live checking

The relation and all properties and contracts of the active gadget run automatically, within a
2-second budget; on the tab of a stub, so does its `implement` check. A check that needs longer
is stopped and stays **Stale** until you run it with
its **Run** button (**Compute** for a relation) or with **Run all checks**. **Run all checks**
also runs every test, which can take minutes; tests never run after an edit. Everything outside the active tab is Stale until
it is run. Results are cached by fingerprint in the browser, so an unchanged check is never run
twice, also across reloads.

## Relation table

One column per port and per summary (Σ), one row per interface state.

- **Columns:** untick a column to project the relation onto the others. Rows that become equal
  are merged.
- **Filters:** click a value to keep only rows with that value; click the filter chip to remove
  it.
- **Inputs and outputs:** tick _inputs/outputs_ and mark some columns as inputs. For each input
  combination, the table shows the set of achievable values of every other column.
- **Witnesses:** click ◉ in the **Paint** column, in front of a row, to paint a witness of that state on the canvas. With
  the button focused, the arrow keys step through further witnesses.
- **Freeze as contract** writes the current relation into an exact `table` contract after the
  gadget.
- **Show program** displays the assembled clingo program, its command line, and buttons to copy
  it or export it as `.lp` files that native clingo re-runs.

## Properties and contracts

Each shows its status, run time and a Run button. A failed check opens by itself: a property
shows the falsifying binding and every query under it with its value and witness; a contract
shows its diff, with the rows _realisable but not allowed_ beside the rows _allowed but not
realisable_. **Paint** and ◉ show a witness on the canvas.

## Review notes

The **Notes** tab beside Results shows the review notes of the project: what changed since the
last hand-off, the threads with an AI (those waiting for you first, with Reply and Resolve), a
form for a new note, and the proof sketch with the blocks that implement each step. The tab and
the project tree count the threads that wait for you. The sketch shows what the current results
say about each step. Notes on lines of a gadget or an instance mark their elements on the canvas
and in the reduction viewer. **From a proof sketch…** on the start screen starts a review with
a project that holds only your sketch. **Hand off to the AI…** adds your round
and the stamp, then copies the project for a chat or saves it for Claude Code; **Load the new
version…** reads the AI's version from a file, as one undoable edit. Dropping a file with the
name of the open project on the window does the same. See [Reviewing with an AI](review.md) and
[Working with Claude Code](claude-code.md).

## Console

- **Problems:** all diagnostics; click a position to jump there.
- **Log:** finished checks with their status and time, saves and other events.
- **Jobs:** queued and running checks, each with a Cancel button, and **Cancel all**.
  Cancelling restarts that solver engine. While checks run, the toolbar shows how many, with a
  turning ring; click it to open this tab.

**Hide** collapses the console to its tab strip, which still shows the counts; a tab opens it
again. Drag its top edge, or focus the edge and press Up or Down, to change its height. Both
choices are kept in the browser.

## Files and storage

- **Autosave:** every edit is saved in the browser (IndexedDB). Reloading the page reopens the
  project, and the start screen lists recent projects; **forget** removes one from the list.
- **New** shows the start screen: the gallery, a blank project, a file, or **Back to** the
  project that is open.
- **Open** reads a `.gdg` file; you can also drop one on the window.
- **Save** writes back to the opened file where the browser supports it (Chrome, Edge);
  elsewhere it downloads the file.
- **Settings** holds the limits of every check and the colour theme.
- The **theme** button in the toolbar, beside Settings, cycles through **Auto**, **Light** and
  **Dark**. Auto follows the system setting and changes with it. The choice belongs to this
  browser, not to the project, and lasts across reloads.

<!-- generated:limits -->
<!-- Generated by `pnpm gen-help` from core. Do not edit. -->
| Limit | Default | When reached |
| --- | --- | --- |
| Time budget for automatic checks after an edit, active tab | 2 s | the check stops and stays Stale until it is run explicitly |
| Timeout for an explicitly started check | 60 s | Unknown |
| Timeout per solver call inside a test | 10 s | Unknown for that instance; the test option `timeout` overrides it |
| Rows in a cached relation table | 100,000 rows | a relation is Unknown; property queries fall back to solver calls |
| Solver calls per property | 5,000 calls | Unknown |
| Solver calls per quantified decision | 20,000 calls | Unknown for that instance or `qsat` query |
| Solver calls per synthesis | 50,000 calls | Unknown |
| Candidates guessed per synthesis | 5,000 candidates | Unknown |
| Facts from alias expansion in a backward map | 200,000 facts | only representative names are supplied, and the map must use `rep/2` |
<!-- /generated -->

## Sharing, export and import

**Share** gives a link that carries the project. **Export** downloads the project, exports the
block of the active tab as a fragment file, and imports a fragment. The **Included files** list
under the project tree shows the files the project includes, with a refresh button for fetched
ones. All of this is described in [Sharing and including files](sharing.md).

## Dialogs and the keyboard

Help, Settings, Share and Export are dialogs: the focus moves into them, Tab stays inside,
Escape closes them, and the focus returns to where it was. The tabs of the open objects, and the
two tabs of the Help area, move with the left and right arrow keys. Status marks in the project
tree are read out in words by screen readers.

A plain ASP playground remains available at `#playground`.
