# FAQ

**Does Verified mean the reduction is correct?**
No. Verified means that the property or contract holds for this finite gadget, by exhaustive
search, relative to the encoding and the solver. Correctness of a reduction also needs the
composition argument (milestone 5) and, as evidence, end-to-end tests (milestone 6).

**Why is a check Stale?**
An input changed since its last run, or it has not been run yet, or it needed longer than the
2-second budget for automatic checks. Press its Run button, or Run all checks.

**Why is a check blocked?**
The block, its gadget or its problem has an error. Fix the errors in the Problems tab first.

**Where is my project stored?**
In this browser's IndexedDB, saved on every edit. Use Save to write a `.gdg` file. Clearing the
site data of the browser removes the stored projects and the result cache.

**Can I run the checks outside the browser?**
Yes: `pnpm cli check project.gdg` runs the same checks in Node, and `pnpm cli export` writes any
check as standalone `.lp` files for native clingo. See [Command line](cli.md).

**Can I use Python scripts in clingo?**
No: the browser build of clingo has Lua only.

**Why does an include not load?**
The app resolves `https` includes. Relative includes work in the command-line checker; in the
app they need an opened folder, which arrives in milestone 8.
