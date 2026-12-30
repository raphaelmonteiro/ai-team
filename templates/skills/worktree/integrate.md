# Integrate a front into the working branch

Read when the orchestrator asks you to integrate your front. It completes the skill `worktree`, which is
already loaded with you: the script, the folders and what is prohibited are there.

After an approved review (and validation, when there is one), the orchestrator asks each
dev to integrate their front:

1. `.claude/skills/worktree/wt.sh integrate <id> <front>`: checks the change
   (every commit recorded and in a `Commits reviewed:` line of
   `review-report.md`, last round `APPROVED`, gate and tests lines at the head,
   validation `APPROVED` at the head when section 3 has tasks, nothing
   uncommitted; `wt.sh verify <id> <front>` runs it alone and changes nothing)
   and then does the `merge --no-ff` of `change/<id>` into the working
   branch, in the main checkout; prints the merge sha. An ad-hoc task has no
   artifacts: `wt.sh integrate <slug> <front> --approved <sha>`, with the head
   the reviewer approved. If the check fails, the main checkout is not on the
   working branch or there is a conflict, the script does not integrate and
   says why: return the message to the orchestrator, which asks for what is
   missing (a review round, a gate, a validation). Do not merge by hand and do
   not touch a report or a marker to get past the check. A second call on an
   integrated change does nothing and prints the same merge sha.
2. The gate of the merge. The script says whether the merged code is the one
   the gate ran on:
   - `same code as <sha>`, and the `gate` line of **your** section (ad-hoc task:
     the one in your reply) is at that sha: do not run it again, that line is
     the gate. When the change touched a dependency manifest or lockfile,
     install the dependencies in the main checkout.
   - Anything else, including a gate at that sha that is only the other
     front's: Run the gate in the main checkout. Red: do not push, do not undo
     the merge; return the output to the orchestrator.
3. Green: {{#if GIT_NO_PUSH}}nothing to push; the developer pushes the working branch{{else}}`git push origin <working branch>`{{/if}}.
4. `.claude/skills/worktree/wt.sh close <id> <front>`: removes **your** front's
   worktree and deletes its local branch. Always name the front: another front of the
   change may still be working. A front not yet integrated stays.

Return the merge sha and the gate line. Say whether the gate ran on the merge or
is the recorded one.
