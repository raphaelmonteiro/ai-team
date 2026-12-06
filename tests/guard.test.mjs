// guard.mjs tests: what each team role is refused in PreToolUse, and what is not.
//   node tests/guard.test.mjs
import assert from 'node:assert/strict';
import { guard, denyOutput, ROLES, lex } from '../dashboard/guard.mjs';

const bash = (agent, command) => guard({ hook_event_name: 'PreToolUse', agent_type: agent, tool_name: 'Bash', tool_input: { command } }, {});
const file = (agent, tool, file_path) => guard({ hook_event_name: 'PreToolUse', agent_type: agent, tool_name: tool, tool_input: { file_path } }, {});
const denied = (r, msg) => assert.ok(r && r.startsWith('ai-team guard ('), msg + ` (got ${JSON.stringify(r)})`);
const allowed = (r, msg) => assert.equal(r, null, msg);

{   // devs: add by path, hooks on, no discards; everything else goes on
  for (const dev of ['builder', 'integrator', 'provisioner']) {
    denied(bash(dev, 'git add -A'), `${dev}: git add -A`);
    denied(bash(dev, 'git add --all && git commit -m x'), `${dev}: --all in a chain`);
    denied(bash(dev, 'cd backend && git add .'), `${dev}: git add . after cd`);
    denied(bash(dev, 'git add -u'), `${dev}: git add -u`);
    denied(bash(dev, 'git -C /tmp/wt add -A'), `${dev}: -C before the subcommand`);
    denied(bash(dev, 'git commit -m "x" --no-verify'), `${dev}: --no-verify`);
    denied(bash(dev, 'git stash'), `${dev}: stash`);
    denied(bash(dev, 'git stash pop'), `${dev}: stash pop`);
    denied(bash(dev, 'git reset --hard HEAD~1'), `${dev}: reset --hard`);
    denied(bash(dev, 'git restore src/a.ts'), `${dev}: restore`);
    denied(bash(dev, 'git checkout -- src/a.ts'), `${dev}: checkout --`);
    denied(bash(dev, 'git checkout .'), `${dev}: checkout .`);
    denied(bash(dev, 'git clean -fd'), `${dev}: clean`);
    denied(bash(dev, 'git push --force origin change/x'), `${dev}: forced push`);
    denied(bash(dev, 'git push -f'), `${dev}: push -f`);
    denied(bash(dev, 'git push --force-with-lease=main'), `${dev}: force-with-lease`);
    denied(bash(dev, 'docker compose down -v'), `${dev}: compose down -v`);
    denied(bash(dev, 'docker-compose -f infra/compose.yml down --volumes'), `${dev}: compose down --volumes`);
    denied(bash(dev, 'docker volume prune -f'), `${dev}: volume prune`);
    denied(bash(dev, 'find / -name "*.env"'), `${dev}: find /`);
    allowed(bash(dev, 'git add src/a.ts src/b.ts'), `${dev}: add by path`);
    allowed(bash(dev, 'git add ./src/a.ts'), `${dev}: ./ path is not .`);
    allowed(bash(dev, 'git add -p src/a.ts'), `${dev}: add -p by path`);
    allowed(bash(dev, 'git commit -m "feat: x"'), `${dev}: commit`);
    allowed(bash(dev, 'git push -u origin change/x'), `${dev}: plain push`);
    allowed(bash(dev, 'git reset HEAD src/a.ts'), `${dev}: soft reset of the index`);
    allowed(bash(dev, 'git checkout -b change/x'), `${dev}: checkout -b`);
    allowed(bash(dev, 'git checkout change/x'), `${dev}: checkout branch`);
    allowed(bash(dev, 'docker compose down'), `${dev}: compose down without -v`);
    allowed(bash(dev, 'docker compose up -d && docker compose logs -f api | head'), `${dev}: compose up`);
    allowed(bash(dev, 'find . -name "*.ts" | xargs grep -l x'), `${dev}: find in the project`);
    allowed(bash(dev, 'find ./src -name "*.ts"'), `${dev}: find ./src`);
    allowed(bash(dev, 'make test'), `${dev}: gate`);
    allowed(bash(dev, 'git log --oneline -5 | cat'), `${dev}: log in a pipe`);
    allowed(bash(dev, 'echo "git add -A is forbidden"'), `${dev}: the words inside echo are not a git call`);
  }
}
{   // spec-writer: commit rules and env, but no discard rules (it never holds code)
  denied(bash('spec-writer', 'git add -A'), 'spec-writer: add -A');
  denied(bash('spec-writer', 'git commit --no-verify -m x'), 'spec-writer: --no-verify');
  denied(bash('spec-writer', 'docker compose down -v'), 'spec-writer: env');
  allowed(bash('spec-writer', 'git stash'), 'spec-writer: stash is not in its rules');
  allowed(bash('spec-writer', 'openspec validate add-x --strict'), 'spec-writer: openspec');
}
{   // reviewer and validator: read-only git, reports only
  for (const ro of ['reviewer', 'validator']) {
    for (const c of ['git commit -m x', 'git add a', 'git switch main', 'git checkout -b x', 'git stash', 'git reset --hard', 'git restore a', 'git clean -fd',
      'git branch -d x', 'git branch -D x', 'git merge x', 'git rebase main', 'git push', 'git pull', 'git rm a', 'git mv a b', 'git cherry-pick abc', 'git tag v1', 'git worktree add ../x',
      'cd .claude/worktrees/x && git commit -am fix', 'git -C /tmp/wt push origin x']) denied(bash(ro, c), `${ro}: ${c}`);
    for (const c of ['git show --stat abc', 'git show abc:src/a.ts', 'git log --oneline main..change/x', 'git diff abc~1 abc -- src/a.ts', 'git status --short', 'git cat-file -e abc',
      'git branch --show-current', 'git branch -a', 'git branch', 'git stash list', 'git worktree list', 'git show -U0 abc -- a.ts | head -50', 'git rev-parse HEAD',
      'wc -c openspec/changes/x/review-report.md', 'curl -s http://localhost:8080/api/x', 'make test', 'docker compose logs api']) allowed(bash(ro, c), `${ro}: ${c}`);
    denied(bash(ro, 'docker compose down -v'), `${ro}: env rules too`);
  }
  for (const tool of ['Write', 'Edit', 'MultiEdit']) {
    allowed(file('reviewer', tool, 'openspec/changes/add-x/review-report.md'), `reviewer: ${tool} on its report`);
    allowed(file('reviewer', tool, '/Users/me/proj/openspec/changes/add-x/review-report.md'), `reviewer: ${tool} absolute path`);
    denied(file('reviewer', tool, 'openspec/changes/add-x/validation-report.md'), `reviewer: ${tool} on the validator's report`);
    denied(file('reviewer', tool, 'openspec/changes/add-x/tasks.md'), `reviewer: ${tool} on tasks.md`);
    denied(file('reviewer', tool, 'src/a.ts'), `reviewer: ${tool} on code`);
    denied(file('reviewer', tool, 'review-report.md'), `reviewer: ${tool} on a report outside openspec/changes`);
    denied(file('reviewer', tool, 'openspec/changes/add-x/sub/review-report.md'), `reviewer: ${tool} nested folder`);
    denied(file('reviewer', tool, 'openspec/changes/archive/2026-add-x/../add-y/review-report.md'), `reviewer: ${tool} dot-dot path`);
    allowed(file('validator', tool, 'openspec/changes/add-x/validation-report.md'), `validator: ${tool} on its report`);
    allowed(file('validator', tool, 'openspec/changes/add-x/tasks.md'), `validator: ${tool} marks section 3 and the state line in tasks.md`);
    denied(file('validator', tool, 'openspec/changes/add-x/review-report.md'), `validator: ${tool} on the reviewer's report`);
    denied(file('validator', tool, 'openspec/changes/add-x/design.md'), `validator: ${tool} on design.md`);
  }
  denied(guard({ hook_event_name: 'PreToolUse', agent_type: 'reviewer', tool_name: 'NotebookEdit', tool_input: { notebook_path: 'a.ipynb' } }, {}), 'reviewer: NotebookEdit');
  allowed(guard({ hook_event_name: 'PreToolUse', agent_type: 'reviewer', tool_name: 'Edit', tool_input: {} }, {}), 'no path: nothing to judge');
  allowed(file('builder', 'Edit', 'src/a.ts'), 'devs write code');
  allowed(file('builder', 'Write', 'openspec/changes/add-x/design.md'), 'builder writes design.md');
}
{   // outside the team or outside PreToolUse: never a word
  allowed(guard({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git add -A' } }, {}), 'main session (no agent_type)');
  allowed(guard({ hook_event_name: 'PreToolUse', agent_type: 'orchestrator', tool_name: 'Bash', tool_input: { command: 'git add -A' } }, {}), 'orchestrator has no rules');
  allowed(guard({ hook_event_name: 'PreToolUse', agent_type: 'Explore', tool_name: 'Bash', tool_input: { command: 'git add -A' } }, {}), 'a built-in agent');
  allowed(guard({ hook_event_name: 'PreToolUse', agent_type: 'my-agent', tool_name: 'Bash', tool_input: { command: 'git add -A' } }, {}), "the user's own agent");
  allowed(guard({ hook_event_name: 'PostToolUse', agent_type: 'builder', tool_name: 'Bash', tool_input: { command: 'git add -A' } }, {}), 'another event');
  allowed(guard({ hook_event_name: 'PreToolUse', agent_type: 'builder', tool_name: 'Bash', tool_input: { command: 'git add -A' } }, { AI_TEAM_GUARD: '0' }), 'AI_TEAM_GUARD=0');
  allowed(guard({ hook_event_name: 'PreToolUse', agent_type: 'builder', tool_name: 'Bash', tool_input: 'git add -A' }, {}), 'odd tool_input');
  allowed(guard({ hook_event_name: 'PreToolUse', agent_type: 'builder', tool_name: 'Bash' }, {}), 'no tool_input');
  allowed(guard(null, {}), 'null');
  allowed(guard({ hook_event_name: 'PreToolUse', agent_type: 'builder', tool_name: 'Read', tool_input: { file_path: 'x' } }, {}), 'Read is never judged');
}
{   // the state line of tasks.md: only state.sh writes it; the rest of tasks.md stays free
  const T = 'openspec/changes/add-x/tasks.md';
  const L1 = '<!-- state: build · waiting: builder · since: 2026-11-13T10:00Z -->';
  const L2 = '<!-- state: review · waiting: reviewer · since: 2026-11-13T11:00Z -->';
  const disk = { '/p/.ai-team/openspec/changes/add-x/tasks.md': `# Tasks: add-x\n\n${L1}\n\n## 1. Backend\n- [ ] 1.1 a\n` };
  const readFile = (f) => { if (f in disk) return disk[f]; throw new Error('ENOENT'); };
  const call = (agent, tool, tool_input, cwd = '/p') => guard({ hook_event_name: 'PreToolUse', agent_type: agent, cwd, tool_name: tool, tool_input }, {}, { readFile });
  const isState = (r, msg) => { denied(r, msg); assert.match(r, /state\.sh <change-id> <stage> <who>/, msg); };
  for (const agent of ['builder', 'integrator', 'provisioner', 'spec-writer', 'validator']) {
    isState(call(agent, 'Edit', { file_path: T, old_string: L1, new_string: L2 }), `${agent}: Edit changes the line`);
    isState(call(agent, 'Edit', { file_path: `/abs/.ai-team/${T}`, old_string: '# Tasks: add-x\n', new_string: `# Tasks: add-x\n${L2}\n` }), `${agent}: Edit adds a line`);
    isState(call(agent, 'Edit', { file_path: T, old_string: `${L1}\n`, new_string: '' }), `${agent}: Edit removes the line`);
    isState(call(agent, 'MultiEdit', { file_path: T, edits: [{ old_string: '- [ ] 1.1', new_string: '- [x] 1.1' }, { old_string: L1, new_string: L2 }] }), `${agent}: one of the MultiEdit edits changes it`);
    allowed(call(agent, 'Edit', { file_path: T, old_string: '- [ ] 1.1 a', new_string: '- [x] 1.1 a\n  <!-- commits: abc1234 -->' }), `${agent}: ticking a task`);
    allowed(call(agent, 'Edit', { file_path: T, old_string: `${L1}\n\n## 1. Backend`, new_string: `${L1}\n\n## 1. Backend (api)` }), `${agent}: an edit around the line that keeps it`);
    allowed(call(agent, 'MultiEdit', { file_path: T, edits: [{ old_string: '- [ ] 1.1', new_string: '- [x] 1.1' }] }), `${agent}: MultiEdit away from the line`);
  }
  // Write: the header's line must stay what is on disk; a new file comes without one
  const W = '.ai-team/openspec/changes/add-x/tasks.md';
  allowed(call('spec-writer', 'Write', { file_path: W, content: `# Tasks: add-x\n\n${L1}\n\n## 1. Backend\n- [ ] 1.1 a\n- [ ] 1.2 b\n` }), 'Write that keeps the line');
  isState(call('spec-writer', 'Write', { file_path: W, content: `# Tasks: add-x\n\n${L2}\n\n## 1. Backend\n` }), 'Write that changes the line');
  isState(call('spec-writer', 'Write', { file_path: W, content: '# Tasks: add-x\n\n## 1. Backend\n' }), 'Write that drops the line');
  isState(call('spec-writer', 'Write', { file_path: '/p/.ai-team/openspec/changes/add-y/tasks.md', content: `# Tasks: add-y\n${L1}\n` }), 'a new tasks.md with a line');
  allowed(call('spec-writer', 'Write', { file_path: '/p/.ai-team/openspec/changes/add-y/tasks.md', content: '# Tasks: add-y\n\n## 1. Backend\n' }), 'a new tasks.md without one (then state.sh)');
  allowed(call('spec-writer', 'Write', { file_path: W, content: `# Tasks: add-x\n\n${L1}\n\n## 1. Backend\n<!-- state: in a section is not the header -->\n` }), 'a state comment in a section is not the header line');
  // the open fronts line under it is the script's too
  const F1 = '<!-- fronts: builder, integrator -->';
  isState(call('builder', 'Edit', { file_path: T, old_string: F1, new_string: '<!-- fronts: integrator -->' }), 'Edit changes the fronts line');
  isState(call('builder', 'Edit', { file_path: T, old_string: `${L1}\n${F1}\n`, new_string: `${L1}\n` }), 'Edit removes the fronts line');
  allowed(call('builder', 'Edit', { file_path: T, old_string: `${F1}\n\n## 1. Backend`, new_string: `${F1}\n\n## 1. Backend (api)` }), 'an edit around the fronts line that keeps it');
  isState(call('spec-writer', 'Write', { file_path: W, content: `# Tasks: add-x\n\n${L1}\n${F1}\n\n## 1. Backend\n` }), 'Write that adds a fronts line');
  isState(bash('builder', `sed -i '' 's/fronts: builder, /fronts: /' ${T}`), 'Bash: sed -i on the fronts line');
  // only a change's tasks.md
  allowed(call('builder', 'Edit', { file_path: 'docs/notes.md', old_string: L1, new_string: L2 }), 'another file');
  allowed(call('builder', 'Edit', { file_path: 'openspec/changes/archive/2026-11-01-add-x/tasks.md', old_string: L1, new_string: L2 }), 'an archived change');
  denied(call('reviewer', 'Edit', { file_path: T, old_string: L1, new_string: L2 }), 'reviewer: refused anyway (files rule)');
  // the obvious way around through Bash
  for (const c of [`sed -i '' 's/state: build/state: review/' ${T}`, `sed -i.bak -e "s/<!-- state:.*-->/x/" ${W}`, `cd /p && perl -pi -e 's/state: build/state: fix/' ${T}`, `sed --in-place 's/state: a/state: b/' ${T}`])
    isState(bash('builder', c), `Bash: ${c}`);
  for (const c of [`sed -n '1,5p' ${T}`, `grep -n "state:" ${T}`, `.claude/ai-team/dashboard/state.sh add-x review reviewer`, `sed -i '' 's/1.1 a/1.1 b/' ${T}`, `sed -i '' 's/state/x/' src/state.ts`])
    allowed(bash('builder', c), `Bash: ${c}`);
}
{   // branch rule with a fake git: commits on a protected branch, pushes to one, GIT_NO_PUSH
  const fakeGit = (branch, common = '/p/.git') => (dir, args) => (args[0] === 'symbolic-ref' ? branch : args[0] === 'rev-parse' ? common : null);
  const run = (agent, command, { branch = 'staging', conf = { GIT_PROTECTED_BRANCHES: 'main' }, git } = {}) =>
    guard({ hook_event_name: 'PreToolUse', agent_type: agent, tool_name: 'Bash', cwd: '/p', tool_input: { command } }, { CLAUDE_PROJECT_DIR: '/p' }, { conf, git: git || fakeGit(branch) });
  for (const dev of ['builder', 'integrator', 'provisioner', 'spec-writer']) {
    denied(run(dev, 'git commit -m x', { branch: 'main' }), `${dev}: commit on main`);
    denied(run(dev, 'git merge change/x', { branch: 'main' }), `${dev}: merge into main`);
    allowed(run(dev, 'git commit -m x'), `${dev}: commit on the work branch`);
    denied(run(dev, 'git push origin main'), `${dev}: push to main`);
    denied(run(dev, 'git push origin HEAD:main'), `${dev}: push HEAD:main`);
    denied(run(dev, 'git push origin +change/x:refs/heads/main'), `${dev}: refspec to refs/heads/main`);
    denied(run(dev, 'git push origin', { branch: 'main' }), `${dev}: plain push while on main`);
    denied(run(dev, 'git push --all origin'), `${dev}: push --all`);
    allowed(run(dev, 'git push -u origin change/x'), `${dev}: push the change branch`);
    allowed(run(dev, 'git push origin --tags'), `${dev}: tags only`);
    denied(run(dev, 'git push -u origin change/x', { conf: { GIT_NO_PUSH: '1' } }), `${dev}: any push with GIT_NO_PUSH`);
    allowed(run(dev, 'git commit -m x', { branch: 'main', conf: {} }), `${dev}: nothing protected, nothing refused`);
  }
  for (const r of ['reviewer', 'validator']) allowed(run(r, 'git log main', { branch: 'main' }), `${r}: reads go on`);
  assert.match(run('builder', 'git commit -m x', { branch: 'main' }), /`git commit` on the protected branch `main` is prohibited/);
  assert.match(run('builder', 'git push', { conf: { GIT_NO_PUSH: '1' } }), /GIT_NO_PUSH=1/);
  // git is asked only for the subcommands that need it
  let calls = 0; const counting = (dir, args) => { calls++; return fakeGit('main')(dir, args); };
  run('builder', 'git status && git log && git add a.ts && git diff', { git: counting });
  assert.equal(calls, 0, 'no git call for reads and add');
  // the folder comes from cd and -C
  const seen = []; const where = (dir, args) => { seen.push(dir); return fakeGit('staging')(dir, args); };
  run('builder', 'cd backend && git commit -m x', { git: where });
  run('builder', 'git -C /wt/x commit -m x', { git: where });
  assert.deepEqual([...new Set(seen)], ['/p/backend', '/wt/x']);
}
{   // branch rule with real repositories: a worktree counts as its repository; a package with its own repository has its own rule
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-team-guard-')));
  const g = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
  const mk = (dir, branch) => { fs.mkdirSync(dir, { recursive: true }); g(dir, 'init', '-q', '-b', branch); g(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'); };
  mk(root, 'main'); mk(path.join(root, 'api'), 'main');
  g(root, 'worktree', 'add', '-q', '-b', 'change/x', path.join(root, 'wt'));
  const conf = { GIT_PROTECTED_BRANCHES: 'main', BACKEND_DIR: 'api', BACKEND_OWN_REPO: '1', BACKEND_PROTECTED_BRANCH: 'release' };
  const real = (command, cwd = root) => guard({ hook_event_name: 'PreToolUse', agent_type: 'builder', tool_name: 'Bash', cwd, tool_input: { command } }, { CLAUDE_PROJECT_DIR: root }, { conf });
  denied(real('git commit -m x'), 'root repository on main');
  allowed(real('git commit -m x', path.join(root, 'wt')), 'its worktree is on change/x');
  denied(real(`git -C ${path.join(root, 'wt')} push origin main`), 'push to main from the worktree: same repository');
  allowed(real('cd api && git commit -m x'), 'the package repository protects release, not main');
  denied(real('cd api && git push origin release'), 'push to the package protected branch');
  // the folder of a subshell does not leak, a pushd is undone by its popd, and a folder the guard cannot know or
  // that is no repository is judged as the session's own
  denied(real('(cd /tmp && ls) && git commit -m x'), 'a cd inside a subshell stays there');
  denied(real('pushd /tmp && ls && popd && git commit -m x'), 'popd comes back');
  denied(real('cd $(git rev-parse --show-toplevel) && git commit -m x'), 'a cd the guard cannot follow keeps the folder');
  denied(real('cd "$CLAUDE_PROJECT_DIR" && git commit -m x'), 'a cd into a variable keeps the folder');
  denied(real('cd /nonexistent-ai-team && git commit -m x'), 'a folder that is not there is judged as the session folder');
  allowed(real(`(cd ${path.join(root, 'wt')} && git commit -m x)`), 'the subshell itself is in the worktree');
  denied(real('git push origin 2>&1'), 'a redirection is not a refspec: the push goes to the current branch');
  denied(real('git push origin > /tmp/push.log'), 'nor is the file of a redirection');
  allowed(real('git push origin change/x 2>&1 | tail -5'), 'the change branch, with a redirection');
  fs.rmSync(root, { recursive: true, force: true });
}
{   // a command is read the way the shell splits it: quotes, spaces, chains, groups
  assert.deepEqual(lex('cd "/a b/c" && git -C \'/x y\' add -A').map((p) => p.words), [['cd', '/a b/c'], ['git', '-C', '/x y', 'add', '-A']]);
  assert.deepEqual(lex('echo "a && b; c | d" | cat').map((p) => p.words), [['echo', 'a && b; c | d'], ['cat']]);
  assert.deepEqual(lex('a 2>&1 | b &> f; (c d) ; e\\ f g\\\nh').map((p) => p.words), [['a'], ['b'], ['c', 'd'], ['e f', 'gh']], 'redirections are not arguments');
  assert.deepEqual(lex('(cd /tmp && ls) && git status > out.txt').map((p) => [p.sub, p.words]), [['1', ['cd', '/tmp']], ['1', ['ls']], ['', ['git', 'status']]], 'a subshell is named');
  assert.deepEqual(lex('x=$(git rev-parse HEAD) & wait').map((p) => p.words), [['x=$'], ['git', 'rev-parse', 'HEAD'], ['wait']]);
  assert.equal(lex('docker compose down -v && true')[0].text, 'docker compose down -v');
  assert.deepEqual(lex(''), []);
  // what the shell does not run is not read as a command; what it runs inside quotes or as text is
  for (const dev of ['builder', 'integrator', 'provisioner']) {
    denied(bash(dev, "# Let's stage everything\ngit add -A && git commit -m wip"), `${dev}: an apostrophe in a comment hides nothing`);
    denied(bash(dev, "# don't run hooks\ngit commit --no-verify -m x"), `${dev}: the command after a comment is read`);
    denied(bash(dev, "cat > /tmp/n.txt <<'EOF'\nIt's done\nEOF\ngit push --force origin change/x"), `${dev}: the command after a here-document is read`);
    allowed(bash(dev, 'cat > notes.txt <<EOF\nnever run git add -A here\nEOF'), `${dev}: the text of a here-document is not a command`);
    allowed(bash(dev, 'git status # git add -A would be wrong'), `${dev}: a trailing comment is not a command`);
    denied(bash(dev, 'bash <<EOF\ngit add -A\nEOF'), `${dev}: a here-document fed to a shell is commands`);
    denied(bash(dev, 'bash -c "git add -A"'), `${dev}: bash -c runs its text`);
    denied(bash(dev, "eval 'git push --force origin x'"), `${dev}: eval runs its text`);
    denied(bash(dev, 'echo "$(git add -A)"'), `${dev}: a substitution inside double quotes runs`);
    denied(bash(dev, 'echo "`git stash`"'), `${dev}: backticks inside double quotes run`);
    denied(bash(dev, 'git commit -nm wip'), `${dev}: -n in a cluster`);
    denied(bash(dev, 'git commit -anm wip'), `${dev}: -n in a longer cluster`);
    allowed(bash(dev, 'git commit -m "-n is only text"'), `${dev}: a message that looks like a flag`);
    allowed(bash(dev, 'git commit -mnotes'), `${dev}: letters after -m are the message`);
    allowed(bash(dev, 'git commit -m x 2>&1 | tail -3'), `${dev}: a redirection after a commit`);
  }
  denied(bash('reviewer', "# it's fine\ngit checkout main"), 'reviewer: a comment hides nothing');
  for (const dev of ['builder', 'integrator', 'provisioner']) {
    denied(bash(dev, 'git -C "/work/my project" add -A'), `${dev}: -C with a quoted path that has a space`);
    denied(bash(dev, "git -C '/work/my project' add ."), `${dev}: -C in single quotes`);
    denied(bash(dev, 'git "add" -A'), `${dev}: a quoted subcommand`);
    denied(bash(dev, '(cd api && git add -A)'), `${dev}: inside a subshell`);
    denied(bash(dev, 'if git diff --quiet; then git add -A; fi'), `${dev}: inside an if`);
    denied(bash(dev, 'git add -Av'), `${dev}: -A in a flag cluster`);
    denied(bash(dev, 'git add :/'), `${dev}: the whole tree by pathspec`);
    denied(bash(dev, 'git commit -n -m x'), `${dev}: commit -n is --no-verify`);
    denied(bash(dev, 'git push origin +change/x'), `${dev}: a +refspec is a forced push`);
    denied(bash(dev, 'git push -uf origin change/x'), `${dev}: -f in a flag cluster`);
    denied(bash(dev, 'git push --force-with-lease origin change/x'), `${dev}: force-with-lease on the change branch too`);
    denied(bash(dev, 'x=$(git stash)'), `${dev}: inside a command substitution`);
    allowed(bash(dev, 'git commit -m "docs: never git add -A, never --no-verify, never push --force"'), `${dev}: a commit message is one word`);
    allowed(bash(dev, 'git commit -m "a && git stash; git clean"'), `${dev}: separators inside quotes do not split`);
    allowed(bash(dev, 'git commit -m "fix: the -n flag" -m -n'), `${dev}: -n as a message`);
    allowed(bash(dev, "git log --format='%h | %s' -3 | head"), `${dev}: a pipe inside quotes`);
    allowed(bash(dev, 'make test 2>&1 | tail -5'), `${dev}: a redirection is not a separator`);
    allowed(bash(dev, 'git push -u origin change/x'), `${dev}: -u is not -f`);
  }
  const fakeGit = (branch) => (dir, args) => (args[0] === 'symbolic-ref' ? branch : args[0] === 'rev-parse' ? '/p/.git' : null);
  const seen = []; const where = (branch) => (dir, args) => { seen.push(dir); return fakeGit(branch)(dir, args); };
  const run = (command, branch = 'staging') => guard({ hook_event_name: 'PreToolUse', agent_type: 'builder', tool_name: 'Bash', cwd: '/p', tool_input: { command } },
    { CLAUDE_PROJECT_DIR: '/p' }, { conf: { GIT_PROTECTED_BRANCHES: 'main' }, git: where(branch) });
  denied(run('cd "/work/my project" && git commit -m x', 'main'), 'cd to a folder with a space, on a protected branch');
  run("git -C '/work/my project' -C sub commit -m x"); run('{ cd api; git commit -m x; }'); run('if true; then cd web && git commit -m x; fi');
  assert.deepEqual([...new Set(seen)], ['/work/my project', '/work/my project/sub', '/p/api', '/p/web'], 'the folder of the branch rule');
}
{   // files rule against a real project: the path is resolved and has to stay in this project's changes
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-team-guard-')));
  const out = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-team-guard-')));
  for (const d of ['openspec/changes/add-x', '.ai-team/openspec/changes/add-y', '.claude/worktrees/add-x/openspec/changes/add-x', 'my docs']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.mkdirSync(path.join(out, 'openspec/changes/add-x'), { recursive: true });
  fs.symlinkSync(path.join(out, 'openspec/changes/add-x'), path.join(root, 'openspec/changes/linked'));
  fs.symlinkSync(path.join(out, 'nowhere'), path.join(root, 'openspec/changes/dangling'));
  fs.symlinkSync(path.join(out, 'nowhere.md'), path.join(root, 'openspec/changes/add-x/validation-report.md'));
  fs.symlinkSync(root, path.join(out, 'link-to-project'));
  const f = (agent, file_path, { cwd = root, tool = 'Write', env = {}, dir = root } = {}) =>
    guard({ hook_event_name: 'PreToolUse', agent_type: agent, cwd, tool_name: tool, tool_input: { file_path } }, { CLAUDE_PROJECT_DIR: dir, ...env });
  for (const tool of ['Write', 'Edit', 'MultiEdit']) {
    allowed(f('reviewer', 'openspec/changes/add-x/review-report.md', { tool }), `${tool}: relative to the project`);
    allowed(f('reviewer', path.join(root, 'openspec/changes/add-x/review-report.md'), { tool }), `${tool}: absolute`);
    allowed(f('reviewer', '.ai-team/openspec/changes/add-y/review-report.md', { tool }), `${tool}: the .ai-team home`);
    allowed(f('reviewer', '../openspec/changes/add-x/review-report.md', { tool, cwd: path.join(root, 'my docs') }), `${tool}: relative to a subfolder with a space`);
    denied(f('reviewer', 'openspec/changes/add-x/../../src/review-report.md', { tool }), `${tool}: dot-dot out of the change`);
    denied(f('reviewer', path.join(out, 'openspec/changes/add-x/review-report.md'), { tool }), `${tool}: the same names in another project`);
    denied(f('reviewer', 'openspec/changes/linked/review-report.md', { tool }), `${tool}: a change folder that is a link out of the project`);
    denied(f('reviewer', 'openspec/changes/linked/../add-x/review-report.md', { tool }), `${tool}: .. after a link is the parent of where the link leads`);
    denied(f('reviewer', `${root}/src/y\\..\\..\\openspec\\changes\\add-x\\review-report.md`, { tool }), `${tool}: a backslash is part of a name here, not a separator`);
    denied(f('reviewer', 'openspec/changes/dangling/review-report.md', { tool }), `${tool}: a link that leads nowhere`);
    denied(f('reviewer', 'openspec/changes/archive/review-report.md', { tool }), `${tool}: archive is not a change`);
    denied(f('reviewer', 'openspec/changes/add-x/tasks.md', { tool }), `${tool}: the reviewer does not write tasks.md`);
    denied(f('reviewer', 'review-report.md', { tool }), `${tool}: a report at the project root (no cloud review)`);
    allowed(f('validator', '.ai-team/local/evidence/add-x/scripts/flow.mjs', { tool }), `${tool}: the validator's scripts`);
    allowed(f('validator', '.ai-team/local/evidence/add-x/login.png', { tool }), `${tool}: the validator's captures`);
    allowed(f('validator', 'openspec/changes/add-x/tasks.md', { tool }), `${tool}: the validator marks section 3`);
    denied(f('validator', 'openspec/changes/add-x/validation-report.md', { tool }), `${tool}: a report that is a link leading nowhere`);
    allowed(f('validator', '.ai-team/openspec/changes/add-y/validation-report.md', { tool }), `${tool}: the validator's report`);
    denied(f('validator', '.ai-team/local/evidence/flow.mjs', { tool }), `${tool}: evidence without a change folder`);
    denied(f('validator', '.ai-team/local/evidence/add-x/../../../src/a.ts', { tool }), `${tool}: dot-dot out of the evidence`);
    denied(f('validator', path.join(out, '.ai-team/local/evidence/add-x/a.png'), { tool }), `${tool}: evidence of another project`);
    denied(f('validator', 'src/a.ts', { tool }), `${tool}: the validator does not write code`);
    denied(f('reviewer', '.ai-team/local/evidence/add-x/a.png', { tool }), `${tool}: evidence is the validator's`);
  }
  const copy = f('reviewer', '.claude/worktrees/add-x/openspec/changes/add-x/review-report.md');
  denied(copy, "the worktree's copy of the change"); assert.match(copy, /worktree's copy: write openspec\/changes\/add-x\/review-report\.md in the main checkout/);
  const link = path.join(out, 'link-to-project');
  allowed(f('reviewer', path.join(link, 'openspec/changes/add-x/review-report.md'), { cwd: link, dir: link }), 'the project reached through a link is the same project');
  // the cloud review writes its report at the root, and only with the variable
  allowed(f('reviewer', 'review-report.md', { env: { AI_TEAM_REVIEW_CLOUD: '1' } }), 'cloud review: the report at the root');
  denied(f('reviewer', 'src/review-report.md', { env: { AI_TEAM_REVIEW_CLOUD: '1' } }), 'cloud review: only at the root');
  denied(f('validator', 'review-report.md', { env: { AI_TEAM_REVIEW_CLOUD: '1' } }), 'cloud review is the reviewer\'s');
  // without a project root only the shape of the normalized path is judged
  allowed(file('validator', 'Write', '.ai-team/local/evidence/add-x/scripts/flow.mjs'), 'no root: evidence by shape');
  denied(file('validator', 'Write', '.ai-team/local/evidence/add-x/../../x.ts'), 'no root: dot-dot out of the evidence');
  denied(file('reviewer', 'Write', 'openspec/changes/add-x/../../src/review-report.md'), 'no root: dot-dot out of the change');
  denied(file('reviewer', 'Write', 'openspec/changes/archive/review-report.md'), 'no root: archive is not a change');
  // the state rule reads the normalized path too
  const L1 = '<!-- state: build · waiting: builder · since: 2026-11-13T10:00Z -->', L2 = L1.replace('build ·', 'review ·');
  denied(guard({ hook_event_name: 'PreToolUse', agent_type: 'builder', cwd: root, tool_name: 'Edit', tool_input: { file_path: 'openspec/changes/add-x/../add-x/tasks.md', old_string: L1, new_string: L2 } }, {}), 'state line through a dot-dot path');
  fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true });
}
{   // the reviewer's cloud review: a controlled exception, only with AI_TEAM_REVIEW_CLOUD=1 and only on review/<id>
  const fakeGit = (branch) => (dir, args) => (args[0] === 'symbolic-ref' ? branch : args[0] === 'rev-parse' ? '/p/.git' : null);
  const cl = (command, { branch = 'review/add-x', env = { AI_TEAM_REVIEW_CLOUD: '1' }, agent = 'reviewer' } = {}) =>
    guard({ hook_event_name: 'PreToolUse', agent_type: agent, tool_name: 'Bash', cwd: '/p', tool_input: { command } }, { CLAUDE_PROJECT_DIR: '/p', ...env }, { conf: {}, git: fakeGit(branch) });
  for (const c of ['git checkout -b review/add-x', 'git add review-report.md', 'git commit -m "review: add-x"', 'git push origin review/add-x'])
    denied(cl(c, { env: {} }), `without the variable: ${c}`);
  for (const c of ['git checkout -b review/add-x', 'git checkout -b review/add-x change/add-x', 'git switch -c review/add-x', 'git add review-report.md', 'git add ./review-report.md',
    'git commit -m "review: add-x round 1"', 'git commit -q -m x review-report.md', 'git push origin review/add-x', 'git push -u origin review/add-x', 'git push origin HEAD', 'git push'])
    allowed(cl(c), `cloud review: ${c}`);
  for (const c of ['git push origin main', 'git push origin review/add-x main', 'git push origin review/add-x:main', 'git push --force origin review/add-x', 'git push origin +review/add-x', 'git push --all',
    'git add -A', 'git add src/a.ts', 'git add review-report.md src/a.ts', 'git commit -am x', 'git commit --amend -m x', 'git commit --no-verify -m x', 'git checkout -b feature/x', 'git checkout -B review/add-x',
    'git checkout -b review/add-x -- .', 'git checkout main', 'git branch -D review/add-x', 'git merge change/add-x', 'git rebase main', 'git reset --hard', 'git stash', 'git tag v1'])
    denied(cl(c), `cloud review, still refused: ${c}`);
  for (const c of ['git add review-report.md', 'git commit -m x', 'git push']) denied(cl(c, { branch: 'change/add-x' }), `cloud review, off the review branch: ${c}`);
  denied(cl('git push origin review/add-x', { agent: 'validator' }), 'the validator has no cloud review');
  // only the review branch itself goes up: nothing deleted, no tags, no other branch under its name, redirections aside
  for (const c of ['git push origin :review/add-x', 'git push --delete origin review/add-x', 'git push -d origin review/add-x', 'git push origin main:review/add-x',
    'git push origin review/add-x --tags', 'git push --prune origin review/add-x'])
    denied(cl(c), `cloud review, still refused: ${c}`);
  for (const c of ['git push origin review/add-x 2>&1', 'git push origin HEAD:review/add-x', 'git push origin review/add-x:review/add-x', 'git commit -m x 2>&1 | tail -3', 'git add review-report.md 2>&1'])
    allowed(cl(c), `cloud review: ${c}`);
  allowed(cl('git push origin review/add-x', { agent: 'builder' }), 'a dev pushes as before');
}
{   // a conf that is there and cannot be read: nothing is assumed unprotected
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const mk = (text) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ai-team-guard-'))); if (text !== null) { fs.mkdirSync(path.join(d, '.claude')); fs.writeFileSync(path.join(d, '.claude', 'ai-team.conf'), text); } return d; };
  const run = (root, command) => guard({ hook_event_name: 'PreToolUse', agent_type: 'builder', tool_name: 'Bash', cwd: root, tool_input: { command } }, { CLAUDE_PROJECT_DIR: root },
    { git: (dir, args) => (args[0] === 'symbolic-ref' ? 'staging' : args[0] === 'rev-parse' ? path.join(root, '.git') : null) });
  const broken = mk('<<<<<<< HEAD\nPROJECT_NAME=atlas\n'), none = mk(null), good = mk("PROJECT_NAME='atlas'\nGIT_PROTECTED_BRANCHES='main'\n"), empty = mk('');
  for (const c of ['git push origin main', 'git commit -m x', 'git merge change/x', 'git rebase staging']) {
    denied(run(broken, c), `damaged conf: ${c}`); assert.match(run(broken, c), /none of its keys can be read/);
    denied(run(empty, c), `empty conf: ${c}`);
  }
  for (const c of ['git status', 'git add src/a.ts', 'git log -3', 'make test']) allowed(run(broken, c), `damaged conf, a read or an add: ${c}`);
  allowed(run(none, 'git commit -m x'), 'no conf at all (a copied profile): nothing declared, nothing refused');
  allowed(run(none, 'git push origin main'), 'no conf at all: push');
  allowed(run(good, 'git commit -m x'), 'a readable conf: the work branch');
  denied(run(good, 'git push origin main'), 'a readable conf: its protected branch');
  for (const d of [broken, none, good, empty]) fs.rmSync(d, { recursive: true, force: true });
}
{   // the roles that only read do not run the worktree commands that write
  for (const ro of ['reviewer', 'validator']) {
    for (const c of ['.claude/skills/worktree/wt.sh integrate add-x backend', 'bash .claude/skills/worktree/wt.sh open add-x backend', 'cd /p && ./.claude/skills/worktree/wt.sh close add-x'])
      denied(bash(ro, c), `${ro}: ${c}`);
    for (const c of ['.claude/skills/worktree/wt.sh manifest add-x', '.claude/skills/worktree/wt.sh where add-x', '.claude/skills/worktree/wt.sh verify add-x backend'])
      allowed(bash(ro, c), `${ro}: ${c}`);
  }
  allowed(bash('builder', '.claude/skills/worktree/wt.sh integrate add-x backend'), 'a dev integrates');
}
{   // the reason names the role and its file; the output is what Claude Code expects
  const r = bash('reviewer', 'git commit -m x');
  assert.match(r, /^ai-team guard \(reviewer\): `git commit` changes a repository/);
  assert.match(r, /\.claude\/agents\/reviewer\.md\.$/);
  assert.deepEqual(JSON.parse(denyOutput(r)), { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: r } });
  assert.deepEqual(Object.keys(ROLES).sort(), ['builder', 'integrator', 'provisioner', 'reviewer', 'spec-writer', 'validator']);
}

console.log('✓ guard ok');
