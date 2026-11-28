# Reviewing with an AI

You prove a reduction on paper. An AI turns your proof sketch into a GadgetLab project and marks
what it is unsure of. You read the result in the app, answer, and add notes of your own. The AI
then makes the next version. Each pass is a **round**, and all of it is recorded in the project
file as **review notes**: comments that start with `%@`.

```gdg excerpt review_sat3_to_is.gdg
%@ question #q4 (ai, open): This family has a single variable, so S5's "never both x and
%@   not x" is exercised only for one variable. Shall I add a second test with two variables
%@   and two clauses (400 formulas, about half a minute)?
test tiny on sat3_to_is {
```

**With Claude Code**, the file itself goes back and forth on disk, and the round is one command:
[Working with Claude Code](claude-code.md) has that workflow from start to finish. This page
describes the notes, and the loop with an AI in a chat window.

The notes are clingo comments, so no check reads them. Adding or editing a note never makes a
result stale, and a file with notes is still an ordinary project. Open the gallery example
**Reviewing with an AI** (`review_sat3_to_is.gdg`) and keep it beside this page.

## The loop

1. **Sketch on paper.** Number the steps of your argument: S1, S2, … (S2a and S3.1 work too).
   Construction steps and both directions of the correctness proof each get a number.
2. **Round 1: the AI builds the project.** Give the AI your sketch, typed or as a photo, with
   the [AI reference](../ai-reference.md) and the starting prompt below. Or type it into the
   app: **From a proof sketch…** on the start screen writes a project that holds only the
   sketch and opens the hand-off, whose prompt then asks the AI for the first version. It writes the sketch
   into the file, builds the problems, gadgets, properties and a test, and marks each block
   with the steps it implements. It asks about everything your sketch leaves open instead of
   guessing.
3. **Read.** Open the file in the app (Open, or drag it onto the window). The **Notes** tab
   beside Results lists the threads. The ones that wait for you come first. The proof sketch
   shows which blocks implement each step and which steps have no block yet. Run all checks to
   see what holds.
4. **Answer.** Reply to the AI's questions, resolve what is settled, and add questions, change
   requests and to-dos of your own: on a block, on the line at the cursor, on the selected
   lines, or on the whole project. You can also edit the project yourself.
5. **Hand off.** Press **Hand off to the AI…**. The dialog adds a round line with your summary
   and records every block with its status (the `checked` stamp). It then copies the
   instructions, the open threads, the statuses and the whole file for the AI. Paste that into
   your chat with the AI. Besides the threads and the file, it holds the status of each sketch
   step and, for each check that fails, why: a counterexample, the rows that differ, or the
   first failing instances of a test, so the AI need not run the checks to see what fails.
   When the AI answers with the new version, paste it into the same
   dialog and press **Replace the project text**, or, if the AI wrote a file, press **Load the
   new version…** or drop the file on the window. This is one edit, so Undo brings the old
   version back. With Claude Code, **Save for Claude Code** saves the file instead of copying
   it ([Working with Claude Code](claude-code.md)).
6. **Review the new version.** The Notes tab now starts with **Since the hand-off of round n**.
   It lists the blocks the AI changed, added or removed, with their status then and now.
   **Show the changes line by line** opens a diff of the new text against the one you handed
   off. Then go back to step 3.

The loop ends when every step of the sketch is implemented, every thread is resolved, and the
checks say what the proof claims. Usually that means Verified gadget lemmas and a Tested
reduction with its witness maps.

### Starting prompt for round 1

```text
Here is my proof sketch of a reduction (attached). Turn it into a GadgetLab project, following
the AI reference (attached or at <app>/ai-reference.md), part "Review notes":
- write my sketch into the file as `%@ sketch S<n>: ...` lines, numbering my steps as I did;
- mark every block that implements steps with `%@ implements S<n>, ...` above it;
- where my sketch is ambiguous or incomplete, do not guess silently: choose the most likely
  reading, and ask me in a `%@ question` note next to the block;
- point me at the lines that matter most for my argument with `%@ highlight` notes;
- add `%@ round 1 (ai): <summary>` at the top;
- run `gadgetlab check <file>.gdg --json` and fix what fails before you answer.
Return the whole file.
```

From round 2 on, the hand-off dialog writes the prompt for you.

## The example, round by round

The example is 3-SAT to Independent Set after three rounds. The top of the file holds the
history and the sketch:

```gdg excerpt review_sat3_to_is.gdg
%@ round 1 (ai): Created the project from the sketch: both problems, the triangle gadget
%@   `tri` with two properties, the reduction, and a test on every formula with one
%@   variable and three clauses. Raised #q1 and #q2.
%@ round 2 (human): Answered #q1 and #q2. Asked for the witness maps (#c1).
```

The sketch has five steps, S1 to S5. Each block says which steps it implements, and a question
says which step it is about:

```gdg excerpt review_sat3_to_is.gdg
%@ implements S1
%@ question #q1 (ai, resolved) [S1]: Your sketch says "a triangle on its literal occurrences".
%@   I made the three corners ports, so that the conflict edges of S2 can attach to them.
%@   Should clauses with fewer than three literals be allowed?
%@ reply #q1 (human): No: exactly three. A clause may repeat a literal.
%@ reply #q1 (ai): Kept at exactly three; the test's generator repeats literals where needed.
gadget tri : indset {
```

In round 2 the author asked for the witness maps, so that the test checks the argument and not
only the answers. In round 3 the AI added them, answered, and resolved the request. A note
inside a block points at the line below it. Here a highlight shows the author the rule where S5
depends on S2:

```gdg excerpt review_sat3_to_is.gdg
  backward concrete {
    %@ highlight #h1 (ai) [S5]: This is where S5 needs the conflict edges of S2: without
    %@   them a positive and a negative occurrence of x could both be taken, and this rule
    %@   would make x true although a clause relies on not x.
    true(X) :- lit(C,I,X,pos), wit(in(at(c(C),l(I)))).
  }
```

The editor shades note lines, marks each note's first line with a bar in its colour, and marks
the lines an open highlight points at. On the canvas, a ✎ badge marks the elements of the lines
an open note points at; clicking it opens the note in the Notes tab. Two threads are open now. #q4 asks whether to add a larger
test, and #t1 asks you to freeze `tri`'s relation once you agree with it. Answer #q4 in the
Notes tab, then hand the project off. That is round 4.

## The format

Every note line starts with `%@`, which may be indented. A **header** is `%@`, one space, and a
keyword. A **continuation line** is `%@` followed by at least two spaces. It continues the text
of the header above it. `%@` alone is an empty line inside the text, which starts a new paragraph.

| Line                                      | Meaning                                                                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `%@ round 3 (ai): <summary>`              | One round of the review: who made it, and what changed. The highest number is the file's revision                        |
| `%@ sketch S2: <text>`                    | A step of the proof sketch                                                                                               |
| `%@ implements S1, S2`                    | The block below (or around) it implements these steps                                                                    |
| `%@ question #q1 (ai, open) [S2]: <text>` | A thread. Kinds: `question`, `change`, `todo` (open until resolved), `note`, `highlight` (no status unless one is given) |
| `%@ reply #q1 (human): <text>`            | A reply in thread #q1                                                                                                    |
| `%@ checked 2: name=status:hash …`        | The stamp: every block, its status and a hash of its text when it was handed off                                         |

- **Authors** are `ai` and `human`. A thread names its author first, then optionally its status,
  `open` or `resolved`.
- **Ids** start with `#` and are unique in the file. By convention they are a letter for the
  kind and a number: `q` for questions, `c` for change requests, `t` for to-dos, `n` for notes
  and `h` for highlights.
- **Sketch steps** in `[…]` say what a thread is about. They must be steps of the sketch.
- **Where a note belongs.** A note directly above a block belongs to that block. Other notes
  may stand between it and the block, but no empty line. A note inside a block belongs to the
  block and points at the next line that is not a comment, or at every line up to its
  `%@ end #<id>` line. A note followed by an empty line is about the whole project.
- **Rounds and the stamp.** The author's hand-off adds the round line and writes the stamp. The
  AI adds its own round line and leaves the stamp alone. The app compares the stamp with the
  AI's version to show what changed.
- **History stays.** Neither side deletes threads, replies, sketch steps or rounds. A settled
  thread is resolved, not removed.

A malformed note line is a warning, [L20](lint.md#l20). It never blocks a check.

## From the command line

```bash
gadgetlab notes review.gdg            # the sketch, the rounds and the threads
gadgetlab notes review.gdg --json     # the same, for agents (with `waitingFor` per thread)
gadgetlab notes review.gdg --prompt   # the hand-off prompt, with the statuses of a fresh check
gadgetlab notes review.gdg --stamp --round "Answered #q4." --author human
```

`--stamp` checks the project (add `--no-tests` to leave the tests out) and writes the `checked`
stamp into the file. With `--round`, it adds the round line first. Together they are the
hand-off from the command line. An agent working on its own uses `--json` to find the threads
that wait for it.

## Tips

- **Keep steps small.** "S4: the forward direction" gives the AI nothing to point at. "S4: in
  each clause, take its first true literal" becomes a witness map.
- **Ask for questions, not guesses.** The starting prompt asks the AI to ask about anything your
  sketch leaves open. A wrong guess that passes its checks is the expensive kind of mistake.
- **Make the argument checkable.** Properties state gadget lemmas, contracts pin a gadget's
  exact behaviour, and witness maps state both directions of the correctness proof. Ask for
  them by step: "a property for S1", "the witness maps of S4 and S5".
- **A refuted check can be the point.** If the AI shows that a step of your sketch fails, it
  should say so in a note with the counterexample, not hide it.
- **The stamp needs results.** Tests do not run by themselves. Run all checks before you hand
  off, so that the stamp records the tests' statuses too.

Next: the [CLI](cli.md) page has every command and option. The
[AI reference](../ai-reference.md) has the exact rules an AI follows.
