# Fixing a reviewer finding

Read before you fix a blocking `R<k>` or apply a "fix before archiving" item. It completes the skill
`gate-and-commit`, which is already loaded with you: the gate, the commit and the closing markers are there.
In a change, declare the round before the first edit (`state.sh <change-id> fix <your agent name>`) and
close it at the end (`close <your agent name>`), as "Declared state" of the skill says.

- Blocking `R<k>` addressed to you: its `Fix:` line is the direction, not
  the whole job. Fix the defect the finding describes (call the `Reuse:` code
  when there is one), in a new commit, and record the gate again, with the
  same `FILTER`. Before the commit:
  - **Test first.** A finding about behavior gets a unit test that fails on
    the current code and passes after the fix; run it once before the fix to
    see it fail. Cover the case the finding cites and the rule behind it, not
    only the literal example. A finding with no behavior (name, file layout,
    duplication, size) needs no new test.
  - **Callers.** For each function, type or shared value you change, find
    every caller and every other path that goes through it (`grep`), and
    confirm their behavior stays the same: the tests that cover them still
    pass, and a path with no test gets a unit test when the change can reach it.
  - **Same defect elsewhere.** The same mistake in another call site or a
    sibling rule of the same requirement: fix it in the same commit and list
    it in the reply. Anything else you notice goes in the reply, not in the
    commit.
  - **Never delete or weaken a test** that covers a spec scenario or a rule
    to make the fix pass.
  A `Fix:` you cannot apply as written, or one that would break a test,
  another caller or a scenario: do not improvise a different approach;
  return the finding with the reason so the orchestrator sends it back to
  the reviewer. The reply lists, per `R<k>`: the test that failed before,
  the callers checked and the other places fixed.
- "Fix before archiving": new commit, filtered gate recorded again at the
  new head and `<!-- applied: R<k> <sha> -->` in your section. The
  orchestrator then asks the reviewer for one verification round of the
  applied commits: nothing reaches the working branch without being read.
