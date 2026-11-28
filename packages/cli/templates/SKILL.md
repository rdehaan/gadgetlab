---
name: gdg-review
description: One round of the GadgetLab review loop on a .gdg reduction project. Takes the author's hand-off from the downloads folder, answers the review notes, revises and checks the project, and hands it back; or, given a proof sketch and no project yet, builds the first version. Use when the author gives a proof sketch for a reduction, says "your turn" or "next round", or hands off a GadgetLab project.
---

# A round of the GadgetLab review loop

The author proves a reduction on paper and reads the project in the GadgetLab app, in a
browser. You build and revise the project file in this folder. You talk with the author through
review notes: `%@` comments in the file, which no check reads. Each pass is a round.

- CLI: `{{gadgetlab}}`. Below it is written `gadgetlab`: run it as this full command, since
  `gadgetlab` itself is not on the PATH.
- AI reference: `{{help}}/ai-reference.md`. Read part 1 and part 2 ("Review notes", with the
  protocol) once per session before the first round; read the other parts as you need them.
- The author's side of the loop: `{{help}}/guide/claude-code.md`.

Arguments: $ARGUMENTS

## 1. Find the project and take the author's version

- The project is the `.gdg` file the author names; else the one this session worked on; else
  the only `.gdg` file in this folder with review notes. Ask when it is unclear.
- If there is no project yet and the author gives a proof sketch, or the project holds only
  `%@ sketch` lines (the app's **From a proof sketch…** writes such a file), build the first
  version (section 5) after taking the author's hand-off.
- Run `gadgetlab take <file>.gdg`. The app saves the author's hand-off; Firefox puts it in the
  downloads folder as `<name>.gdg` or `<name>(1).gdg`. `take` finds the newest copy that is
  newer than the project file, checks that it is a later version, writes it over the project
  (the old file stays as `<file>.gdg.bak`) and prints the rounds it adds and a line diff.
  **Read the diff**: it is exactly what the author changed, notes and code.
  - `no copy … newer`: the author may have saved over the project file itself (then it is
    already current) or not handed off yet. If `gadgetlab notes <file>.gdg --json` shows no
    new `human` round and no thread with `"waitingFor": "ai"`, ask the author whether they
    handed off, and stop.
  - `older`, `invalid` or `same`: tell the author and stop.
  - `drops …`: the author removed history. Mention it; do not put it back on your own.

## 2. Read

- `gadgetlab notes <file>.gdg --json --check`: the rounds, the sketch with `implementedBy` and
  the `status` of each step (from a check; a reduction counts by its tests), and the threads. Threads with `"waitingFor": "ai"` are yours. Read the author's latest round line.
- `gadgetlab check <file>.gdg --json`: the statuses now. Results of unchanged checks come from
  the cache. Add `--no-tests` while you work on gadgets: a test can take a minute.

## 3. Work: the protocol of part 2

- Answer every thread waiting for you: `%@ reply #<id> (ai): …`. When the thread is settled,
  set its status in its header to resolved: `(human, resolved)` or `(ai, resolved)`. Leave
  it open when you need the author's decision, and say what you need.
- Never delete a thread, reply, sketch step or round; never change the text of the author's
  notes; never touch the `%@ checked` stamp.
- Revise the project. Keep `%@ implements S<n>` above every block that implements a step.
- Where the sketch is ambiguous or has a gap, do not guess silently: take the most likely
  reading and ask in a `%@ question` note next to the block.
- Point the author at the lines that carry the argument with `%@ highlight` notes.
- **When a check is refuted, find out why before you change anything:**
  - a property: `bindings[].counterexample` in the JSON; `gadgetlab explain <file>.gdg
    <gadget> --query "sat(…)"` gives a minimal set of facts that makes the query false;
  - a test: `gadgetlab shrink <file>.gdg <test>` gives the smallest failing instance as an
    `instance` block; the failure's `kind` says which direction fails;
  - a test's message ends with `coverage: …` when rules never fired or relation rows were
    never used: the test is no evidence about those parts.
- **If a step of the sketch is wrong** (not the encoding), say so in a note on that step, with
  the shrunk counterexample, and propose a repair as a `question`. Never weaken a property,
  a contract or a test to make it pass: a refuted check can be the point of the round.

## 4. Finish the round

1. `gadgetlab check <file>.gdg --json`, with the tests. Fix what fails, or explain in a note
   why it fails.
2. `gadgetlab notes <file>.gdg --round "<what changed; which threads you answered>"` adds your
   round line (author `ai`). Do not pass `--stamp`.
3. `gadgetlab notes <file>.gdg` must list no malformed note lines.
4. If this folder is a git repository, commit the file: `Round <n> (ai): <summary>`.
5. Tell the author, in a few lines: what you changed, which threads wait for them, and the
   statuses that matter. End with: "Load the new version in the app: Notes → **Load the new
   version…**, or drop `<file>.gdg` on the app's window."

## 5. Round 1: from a proof sketch

1. Write the sketch at the top as `%@ sketch S<n>: …` lines, with the author's numbering,
   unless the file has them already. A step that bundles several claims may get letters
   (S4a, S4b); say so in a note.
2. Look for the problems in the standard library first (`include "std:<name>".`, listed in
   `{{help}}/guide/library.md`); else `gadgetlab new problem` writes a skeleton.
3. Build the gadgets, properties for the gadget lemmas, the reduction, the witness maps for both
   directions of the correctness proof, and a small test. Mark every block with
   `%@ implements`.
4. Ask about every gap in `%@ question` notes; add highlights.
5. Write no `checked` stamp: the author's first hand-off writes it. Then finish as in
   section 4: your round line is round 1, or the next one after the author's.
