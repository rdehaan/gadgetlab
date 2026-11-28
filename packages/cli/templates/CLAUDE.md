<!-- gadgetlab:begin (written by `gadgetlab init`; run it again to update this section) -->
## GadgetLab projects

This folder holds GadgetLab projects (`.gdg` files): reductions between problems, with gadgets
whose local correctness clingo checks. The author proves the reduction on paper and reads the
project in the GadgetLab app; you build and revise the project files here. You and the author
talk through review notes, `%@` comments in the file.

- **CLI** (GadgetLab {{version}}): `{{gadgetlab}} <command>`. Below it is written `gadgetlab`:
  run it as this full command, since `gadgetlab` itself is not on the PATH.
  `check <file> --json` checks a project; `notes`, `take`, `shrink`, `explain`, `synth`,
  `decide`, `new problem` and `tex` are described in part 9 of the AI reference.
- **AI reference:** `{{help}}/ai-reference.md`. Read parts 1 and 2 before you edit a `.gdg`
  file; part 2 has the review notes and their protocol.
- **A review round:** the skill `/gdg-review` (`.claude/skills/gdg-review/SKILL.md`). Use it
  whenever the author gives you a proof sketch, says it is your turn, or hands a project off.
- **The author's side of the loop:** `{{help}}/guide/claude-code.md`.
- Status words are exact: Verified is an exhaustive check, Tested (n instances) is evidence.
- Never delete review notes, never change the text of the author's notes, and never write
  the `%@ checked` stamp: it is the author's.
<!-- gadgetlab:end -->
