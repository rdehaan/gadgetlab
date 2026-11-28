# FAQ

**Does Verified mean the reduction is correct?**
No. Verified means that the property or contract holds for this finite gadget, by exhaustive
search, relative to the encoding and the solver. Correctness of a reduction also needs the
composition argument (the refinement checks of the composites, see
[Composing gadgets and using stubs](compose.md)) and, as evidence, end-to-end tests
([Writing a reduction and a test](reductions.md)).

**Does Tested mean the reduction is correct?**
No. Tested (n instances) means that no counterexample was found among the n instances tried. Read
the message too: a family without no-instances says nothing about the no direction.

**Why is my composite "Verified, assuming stubs"?**
Some of its children are stubs whose contracts were taken on trust: they have no `implement`
statement, or their `implement` check is not Verified. Implement them, and the status becomes
Verified once the implementations check out.

**Why is a check Stale?**
An input changed since its last run, or it has not been run yet, or it needed longer than the
2-second budget for automatic checks. Press its **Run** button (**Compute** for a relation), or
**Run all checks**.

**Why is a check blocked?**
The block, its gadget or its problem has an error. Fix the errors in the Problems tab first.

**Where is my project stored?**
In this browser's IndexedDB, saved on every edit. Use Save to write a `.gdg` file. Clearing the
site data of the browser removes the stored projects and the result cache.

**Can I run the checks outside the browser?**
Yes: `pnpm cli check project.gdg` runs the same checks in Node, and `pnpm cli export` writes any
check as standalone `.lp` files for native clingo. See [Command line](cli.md).

**Can I develop a reduction with Claude Code?**
Yes. `pnpm cli init <folder>` prepares a folder; you give Claude Code your proof sketch, read and
answer its notes in the app, and hand the file back and forth on disk, also from Firefox. See
[Working with Claude Code](claude-code.md).

**Can I use Python scripts in clingo?**
No: the browser build of clingo has Lua only.

**Why does an include not load?**
An `https` include needs a server that lets other sites read the file. A relative include
needs something to resolve against: open the project by a `?src=` link, or press **Choose the
project folder…** under **Included files** (Chrome and Edge). See
[Sharing and including files](sharing.md).

**I changed a library file. Why does my project still use the old one?**
A fetched file is kept in the browser, so that a project does not change under you and works
offline. Press **refresh** beside the file under **Included files**.

**Can I send a project to someone?**
Yes: press **Share** for a link that carries the project, or host the file and link to it with
`?src=`. See [Sharing and including files](sharing.md).

**Why is a test or a `qsat` query Unknown with "more than 20,000 solver calls"?**
An instance of a quantified problem is decided by nested solving, and one decision may use at
most that many solver calls. Make the instances smaller, write the check without choice rules
so that the shortcut applies, or raise the limit in Settings. See
[Quantified problems](quantified.md).
