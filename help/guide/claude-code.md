# Working with Claude Code

You prove a reduction on paper. [Claude Code](https://claude.com/claude-code) turns your proof
sketch into a GadgetLab project in a folder on your computer, checks it with the command line,
and marks what it is unsure of. You read the project in the app, answer, and hand it back. Claude
Code makes the next version. The project file goes back and forth on disk, so you never copy
text between windows.

This page is the whole workflow, from setting up a folder to the last round. The format of the
notes and an example after three rounds are on [Reviewing with an AI](review.md).

| Who                     | Where                      | Does                                                                 |
| ----------------------- | -------------------------- | -------------------------------------------------------------------- |
| You                     | Paper, then the app        | The proof; reading, answering and adding notes; running the checks   |
| Claude Code             | A terminal, in your folder | Building and revising the file; checking it; finding counterexamples |
| The project file `.gdg` | Your folder                | Everything: the sketch, the rounds, the threads, the project         |

## Once: set up a folder

You need a checkout of GadgetLab with its dependencies installed (`pnpm install`): the command
line runs from it. Then prepare a folder for your reductions:

```bash
cd <gadgetlab checkout>
pnpm cli init ~/reductions
```

`init` writes two files into the folder, with the paths of your checkout filled in:

- `CLAUDE.md` gets a section on GadgetLab: how to run the command line, where the AI reference
  is, and the rules of the review. If the file exists, only that section is added; running
  `init` again replaces the section and leaves the rest alone.
- `.claude/skills/gdg-review/SKILL.md` is the skill `/gdg-review`: one round of the review, from
  taking your version to telling you what changed. `--force` rewrites it, for example after an
  update of GadgetLab.

Two optional steps help. Make the folder a git repository (`git init`); the skill then commits
every round, so the history of the project is in git as well as in its notes. And to run the
command line yourself, add an alias:
`alias gadgetlab="node <gadgetlab checkout>/packages/cli/bin/gadgetlab.mjs"`.

Open the app in your browser: your hosted copy, or `pnpm serve` in the checkout. Claude Code
must run on the same computer as the browser, because both use the folder and your downloads.

## Round 1: from your sketch

1. **Write the sketch with numbered steps**: S1, S2, … (S2a and S3.1 work too). Give every
   construction step and both directions of the correctness proof a number, and keep steps
   small. "S4: in each clause, take its first true literal" becomes a check; "S4: the forward
   direction" does not.
2. **Start Claude Code in the folder** (`claude`) and give it the sketch, typed, as a file or as
   a photo:

   ```text
   /gdg-review Here is my proof sketch of a reduction from 3-SAT to Independent Set
   (sketch.md). Call the project sat3_to_is.gdg.
   ```

   Claude Code writes your sketch into the file as `%@ sketch` lines, uses the problems of the
   [standard library](library.md) where it can, builds the gadgets, properties, the reduction,
   the witness maps and a small test, and marks each block with the steps it implements. Where
   your sketch is ambiguous it asks in a `%@ question` note instead of guessing. It checks the
   project, adds `%@ round 1 (ai)` and tells you what it did.

3. **Open the file in the app**: **Open** (Ctrl+O), or drag it onto the window.

You can also start in the app. On the start screen, **From a proof sketch…** takes your sketch,
typed or pasted, and shows the steps it finds: lines that start with `S1:`, `1.`, `2)` or
`S2a:` start a step, and without numbers each paragraph is one. **Create … and hand it off**
makes a project that holds only the sketch, as `%@ sketch` lines, and opens the hand-off: press
**Save for Claude Code**, then type `/gdg-review` in Claude Code in your folder (with Firefox,
the file is in your downloads folder, and `gadgetlab take` brings it into the folder). Claude
Code builds the first version from the file.

## Every round after that

### In the app: read and answer

1. Open the **Notes** tab beside Results. The threads that wait for you come first. **What
   changed** lists the blocks Claude Code changed, added or removed, with their status then and
   now; **Show the changes line by line** opens a diff against the version you handed off. The
   proof sketch shows which blocks implement each step, which steps have none yet, and what the
   current results say about each step: verified, tested, refuted, unknown, or not checked yet.
   The worst result among a step's blocks counts, and a reduction counts by the tests on it.
   Notes that point at lines of a gadget or an instance put a ✎ badge on their elements, on the
   block's canvas and in the reduction viewer.
2. **Run all checks**. Tests do not run by themselves, and the hand-off records the status of
   every block.
3. Answer: reply to the threads, resolve what is settled, and add questions, change requests
   and to-dos of your own, on a block, on the line at the cursor, on the selected lines or on
   the project. You can edit the project yourself too.
4. **Hand off**: press **Hand off to the AI…**, write in one line what you did in this round,
   and press **Save for Claude Code**. The app adds your round line and the `checked` stamp
   (every block, its status and a hash of its text), and saves the file:
   - In Chrome and Edge it writes the file you opened. The first time, the browser asks for
     permission.
   - Firefox and Safari cannot write files, so they download it: `sat3_to_is.gdg` in your
     downloads folder, or `sat3_to_is(1).gdg` when an older copy is there. That is fine: Claude
     Code picks it up from there.

### In Claude Code: the next version

5. Type `/gdg-review`, or just "your turn". Claude Code:
   1. runs `gadgetlab take sat3_to_is.gdg`, which finds your hand-off in the downloads folder,
      checks that it is a later version of the project, writes it over the project file (the
      old one stays as `sat3_to_is.gdg.bak`) and prints what you changed, line by line;
   2. reads the threads that wait for it (`gadgetlab notes --json`) and the statuses
      (`gadgetlab check --json`);
   3. answers your threads, revises the project, and raises its own points as new notes;
   4. checks the project again, with the tests, and adds its round line with
      `gadgetlab notes --round "…"`;
   5. tells you in a few lines what it changed and which threads wait for you.

### Back in the app

6. In the Notes tab, press **Load the new version…** and choose the project file in your folder,
   or drag the file onto the window: a file with the name of the open project loads as its new
   version, not as a new project. The new version replaces the text as one edit, so **Undo**
   brings yours back. Then go back to step 1.

The loop ends when every step of the sketch is implemented, every thread is resolved, and the
checks say what your proof claims: usually Verified gadget lemmas, and a Tested reduction with
its witness maps.

## When a step of your sketch is wrong

A flawed sketch shows up as a check that is **Refuted**. Claude Code is told to find out why
before it changes anything, and never to weaken a check until it passes:

- For a property, the counterexample is in the check's result, and `gadgetlab explain` gives a
  smallest set of the gadget's facts that makes the query false
  ([Properties and contracts](properties.md)).
- For a test, `gadgetlab shrink` reduces the failing instance to a smallest one that still fails
  and writes it as an `instance` block ([How much a test shows](evidence.md)).

In the Notes tab, the step shows as **refuted**, and so does every step its blocks implement.

When the failure is in your argument and not in the encoding, Claude Code says so in a note on
that step, with the small counterexample, and proposes a repair as a question. The decision is
yours: answer the question, change the sketch step, or ask for another repair. In the app, open
the instance block it added to see the counterexample on the canvas.

## The commands behind it

You rarely need these yourself; they are what Claude Code runs.

| Command                                    | What it does                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------- |
| `gadgetlab init <dir>`                     | Prepares a folder: the `CLAUDE.md` section and the skill `/gdg-review`          |
| `gadgetlab take <file>.gdg`                | Takes your hand-off from the downloads folder, and prints what you changed      |
| `gadgetlab notes <file>.gdg --json`        | The sketch, the rounds and the threads, with the ones waiting for the AI marked |
| `gadgetlab notes <file>.gdg --check`       | The same, with the status of each sketch step from a check                      |
| `gadgetlab check <file>.gdg --json`        | Every check, with counterexamples; unchanged results come from the cache        |
| `gadgetlab shrink <file>.gdg <test>`       | A smallest failing instance of a test                                           |
| `gadgetlab explain <file>.gdg <gadget> …`  | The facts that make a query false                                               |
| `gadgetlab notes <file>.gdg --round "<…>"` | Adds the AI's round line, without a check                                       |

The [command line](cli.md) page describes every option.

## Details

- **Where `take` looks.** In `$GADGETLAB_DOWNLOADS` if it is set, else `$XDG_DOWNLOAD_DIR`, else
  the downloads folder of your desktop (`~/.config/user-dirs.dirs`), else `~/Downloads`. It
  takes the newest copy named like the project (`name.gdg`, `name(1).gdg`, `name (1).gdg`,
  `name-1.gdg`) that is newer than the project file. `--from <file or folder>` names it
  yourself.
- **What `take` refuses.** A file that is not a project, a copy equal to the project, and a
  version with fewer rounds than the project file (an old download, or the wrong file);
  `--force` takes an older version anyway. If your version drops threads, replies, rounds or
  sketch steps, `take` warns, because the review keeps all history.
- **Saving over the file yourself.** If Firefox asks where to save downloads, you can save the
  hand-off over the project file in your folder. `take` then finds nothing newer, and Claude Code
  goes on with the file as it is.
- **What the app refuses.** Loading a file that is not a project, or the version you already
  have. An older version (fewer rounds) loads only after you confirm. When the new version drops
  history, the console says which.
- **Opening a copy as a separate project.** Use **Open** instead of dragging: Open always opens
  a project of its own.
- **Without Claude Code.** With an AI in a chat window, the hand-off dialog copies the
  instructions and the whole file instead, and takes the answer back pasted. The copied text
  includes the status of each sketch step and, for every check that fails, its evidence: the
  counterexample of a property, the rows that differ, or the first failing instances of a test.
  See [Reviewing with an AI](review.md).

Next: [Reviewing with an AI](review.md) has the format of the notes and the gallery example
**Reviewing with an AI**, after three rounds.
