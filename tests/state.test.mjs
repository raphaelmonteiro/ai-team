// Tests of dashboard/state.sh, the only writer of the declared state line in a change's tasks.md header:
// valid values, allowed moves, --force, the real clock, in-place rewrite, the line the dashboard parses, and
// a call from a worktree that still writes the main checkout's tasks.md.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { parseDeclaredState } from '../dashboard/board.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-team-state-'));
const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
try {
  const project = path.join(tmp, 'proj');
  const dash = path.join(project, '.claude', 'ai-team', 'dashboard');
  fs.mkdirSync(dash, { recursive: true });
  fs.copyFileSync(new URL('../dashboard/state.sh', import.meta.url), path.join(dash, 'state.sh'));
  fs.chmodSync(path.join(dash, 'state.sh'), 0o755);
  fs.writeFileSync(path.join(project, '.claude', 'ai-team.conf'), "PROJECT_NAME='p'\nOPENSPEC_HOME='.ai-team'\n");
  const chg = path.join(project, '.ai-team/openspec/changes/add-x');
  fs.mkdirSync(chg, { recursive: true });
  const tasks = path.join(chg, 'tasks.md');
  const body = '## 1. Backend\n- [x] 1.1 a\n<!-- state: not the header -->\n';
  fs.writeFileSync(tasks, `# Tasks: add-x\n\n<!-- state: build · waiting: builder · since: 2026-11-13T12:00Z -->\n<!-- depends on: y -->\n\n${body.replace('[x]', '[ ]')}`);
  fs.chmodSync(tasks, 0o644);
  const run = (...args) => spawnSync('bash', ['.claude/ai-team/dashboard/state.sh', ...args], { cwd: project, encoding: 'utf8' });
  const runEnv = (env, ...args) => spawnSync('bash', ['.claude/ai-team/dashboard/state.sh', ...args], { cwd: project, encoding: 'utf8', env: { ...process.env, ...env } });
  const header = () => fs.readFileSync(tasks, 'utf8').split(/^## /m)[0];
  const declared = () => parseDeclaredState(header());

  // a move the cycle does not allow is refused and nothing changes
  const before = fs.readFileSync(tasks, 'utf8');
  let r = run('add-x', 'integration', 'builder');
  assert.equal(r.status, 3); assert.match(r.stderr, /"build"; "integration" is not a move/); assert.match(r.stderr, /allowed: build \(same\) spec review/);
  assert.equal(fs.readFileSync(tasks, 'utf8'), before);

  // review is not a move while a task of sections 0 to 2 is open: one dev finishing is not the change being ready
  r = run('add-x', 'review', 'reviewer');
  assert.equal(r.status, 3); assert.match(r.stderr, /still has open tasks in sections 0 to 2 \(1\.1\)/); assert.match(r.stderr, /close <dev>/);
  assert.equal(fs.readFileSync(tasks, 'utf8'), before);
  fs.writeFileSync(tasks, before.replace('- [ ] 1.1 a', '- [x] 1.1 a'));

  // an allowed move: rewritten in place, real clock, the rest of the file untouched
  const t0 = Date.now();
  r = run('add-x', 'review', 'reviewer');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /add-x build → review \(waiting: reviewer/);
  let d = declared();
  assert.equal(d.valid, true); assert.equal(d.stage, 'review'); assert.equal(d.waiting, 'reviewer');
  assert.ok(Math.abs(d.since - t0) < 120_000, 'since is now, not a made-up round time');
  assert.ok(fs.readFileSync(tasks, 'utf8').endsWith(body), 'sections untouched, a state comment in the body left alone');
  assert.match(header(), /^# Tasks: add-x\n\n<!-- state: review [^\n]*-->\n<!-- depends on: y -->\n\n$/);
  assert.equal(fs.statSync(tasks).mode & 0o777, 0o644, 'permissions kept');

  // a note: one line, cannot close the comment early; the dashboard reads it
  r = run('add-x', 'fix', 'builder', 'R3 · R5', '-->', 'line\nbreak');
  assert.equal(r.status, 0, r.stderr);
  d = declared();
  assert.equal(d.valid, true); assert.equal(d.stage, 'fix'); assert.equal(d.note, 'R3 · R5 -> line break');
  assert.equal((header().match(/<!-- state:/g) || []).length, 1);

  // same stage again (another who) and back to spec are always allowed
  assert.equal(run('add-x', 'fix', 'integrator').status, 0);
  assert.equal(run('add-x', 'spec', 'spec-writer').status, 0);
  assert.equal(declared().stage, 'spec');

  // --force needs a reason, which becomes the note
  assert.equal(run('--force', 'add-x', 'integration', 'builder').status, 2);
  r = run('--force', 'add-x', 'integration', 'builder', 'merged', 'by', 'hand');
  assert.equal(r.status, 0, r.stderr); assert.equal(declared().stage, 'integration'); assert.equal(declared().note, 'merged by hand');
  assert.equal(run('add-x', 'archived', 'queue').status, 0);
  r = run('add-x', 'spec', 'spec-writer');
  assert.equal(r.status, 3); assert.match(r.stderr, /archived/);

  // --show prints the line and the moves
  r = run('--show', 'add-x');
  assert.equal(r.status, 0); assert.match(r.stdout, /<!-- state: archived · waiting: queue/); assert.match(r.stdout, /next: none/);

  // wrong calls: usage, exit 2, nothing written
  const kept = fs.readFileSync(tasks, 'utf8');
  for (const bad of [['add-x', 'reviewing', 'reviewer'], ['add-x', 'review', 'bob'], ['a"b', 'review', 'reviewer'], ['archive', 'spec', 'queue'], ['add-x', 'review'], []]) {
    r = run(...bad);
    assert.equal(r.status, 2, `exit 2 for ${bad.join(' ')}`); assert.ok(r.stderr.length > 0);
  }
  assert.equal(fs.readFileSync(tasks, 'utf8'), kept);
  r = run('nope', 'spec', 'spec-writer');
  assert.equal(r.status, 4); assert.match(r.stderr, /\.ai-team\/openspec\/changes\/nope\/tasks\.md not found/);

  // an invalid line is repaired by any move; a missing line goes under the title; duplicates are dropped
  fs.writeFileSync(tasks, '# Tasks: add-x\n<!-- state: reviewing · waiting: bob -->\n<!-- state: build · waiting: builder · since: 2026-11-13T12:00Z -->\n## 1. Backend\n');
  assert.equal(run('add-x', 'approval', 'developer').status, 0);
  assert.equal((header().match(/<!-- state:/g) || []).length, 1); assert.equal(declared().stage, 'approval');
  fs.writeFileSync(tasks, '# Tasks: add-x\n\n## 1. Backend\n');
  assert.equal(run('add-x', 'spec', 'spec-writer').status, 0);
  assert.match(fs.readFileSync(tasks, 'utf8'), /^# Tasks: add-x\n\n<!-- state: spec · waiting: spec-writer · since: [^\n]+ -->\n\n## 1\. Backend\n$/);
  fs.writeFileSync(tasks, '- [ ] 1.1 a\n');
  assert.equal(run('add-x', 'spec', 'spec-writer').status, 0);
  assert.match(fs.readFileSync(tasks, 'utf8'), /^<!-- state: spec [^\n]+-->\n- \[ \] 1\.1 a\n$/);

  // from a worktree's own copy of the script: it writes the main checkout's tasks.md (artifacts live there)
  fs.writeFileSync(path.join(project, '.gitignore'), '.ai-team/\n.claude/worktrees/\n');
  git(project, 'init', '-q', '.'); git(project, 'add', '.claude', '.gitignore'); git(project, 'commit', '-q', '-m', 'init');
  const wt = path.join(project, '.claude', 'worktrees', 'add-x');
  const w = git(project, 'worktree', 'add', '-q', wt, '-b', 'change/add-x');
  assert.equal(w.status, 0, w.stderr);
  r = spawnSync('bash', ['.claude/ai-team/dashboard/state.sh', 'add-x', 'approval', 'developer'], { cwd: wt, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.equal(declared().stage, 'approval');
  assert.ok(!fs.existsSync(path.join(wt, '.ai-team')), 'nothing written inside the worktree');

  // OpenSpec at the root (OPENSPEC_HOME='.')
  fs.writeFileSync(path.join(project, '.claude', 'ai-team.conf'), "OPENSPEC_HOME='.'\n");
  fs.mkdirSync(path.join(project, 'openspec/changes/add-y'), { recursive: true });
  fs.writeFileSync(path.join(project, 'openspec/changes/add-y/tasks.md'), '# Tasks: add-y\n');
  assert.equal(run('add-y', 'spec', 'spec-writer').status, 0);
  assert.match(fs.readFileSync(path.join(project, 'openspec/changes/add-y/tasks.md'), 'utf8'), /<!-- state: spec/);

  // ---- open fronts: a dev that finishes closes its own front; the review starts when the last one closes -----------
  fs.writeFileSync(path.join(project, '.claude', 'ai-team.conf'), "OPENSPEC_HOME='.ai-team'\n");
  const mk = (id, sections, state = 'approval · waiting: developer') => {
    const dir = path.join(project, '.ai-team/openspec/changes', id); fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, 'tasks.md');
    fs.writeFileSync(f, `# Tasks: ${id}\n\n<!-- state: ${state} · since: 2026-11-13T12:00Z -->\n\n${sections}`);
    return f;
  };
  const head = (f) => fs.readFileSync(f, 'utf8').split(/^## /m)[0];
  const decl = (f) => parseDeclaredState(head(f));
  const frontsOf = (f) => (/<!-- fronts: ([^>]*?) -->/.exec(head(f)) || [])[1] || '';
  const SECT = '## 0. Infra (provisioner)\n\n## 1. Backend (builder)\n- [x] 1.1 a\n\n## 2. Frontend (integrator)\n- [ ] 2.1 b\n\n## 3. Validation (validator)\n- [ ] 3.1 v\n';
  const par = mk('par', SECT);
  assert.equal(run('par', 'build', 'builder').status, 0);
  assert.match(head(par), /<!-- state: build · waiting: builder · since: [^\n]+ -->\n<!-- fronts: builder -->\n/, 'the fronts line sits right under the state line');
  assert.equal(run('par', 'build', 'integrator', 'both', 'fronts').status, 0);
  assert.equal(frontsOf(par), 'builder, integrator'); assert.equal(decl(par).valid, true); assert.equal(decl(par).waiting, 'integrator'); assert.equal(decl(par).note, 'both fronts');
  assert.equal(run('par', 'build', 'integrator', 'both', 'fronts').status, 0); assert.equal(frontsOf(par), 'builder, integrator', 'a front is listed once');
  r = run('--show', 'par'); assert.match(r.stdout, /open fronts: builder, integrator/);
  // the old call cannot take the change to review over a front that is still working
  let kept2 = fs.readFileSync(par, 'utf8');
  r = run('par', 'review', 'reviewer');
  assert.equal(r.status, 3); assert.match(r.stderr, /2 fronts open \(builder, integrator\)/); assert.match(r.stderr, /state\.sh par close <dev>/);
  assert.equal(fs.readFileSync(par, 'utf8'), kept2);
  // the first front closes: the stage stays, waiting for the other
  fs.writeFileSync(par, kept2.replace(/since: [^ ]+Z/, 'since: 2026-11-13T12:00Z')); kept2 = fs.readFileSync(par, 'utf8');
  r = run('par', 'close', 'builder');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /par stays in build \(waiting: integrator; fronts still open: integrator\)/);
  assert.equal(decl(par).stage, 'build'); assert.equal(decl(par).waiting, 'integrator'); assert.equal(frontsOf(par), 'integrator');
  assert.equal(decl(par).sinceIso, '2026-11-13T12:00Z', 'nothing of the state line changed: its clock stays'); assert.equal(decl(par).note, 'both fronts');
  assert.equal(run('par', 'close', 'builder').status, 0); assert.equal(frontsOf(par), 'integrator', 'a repeated close changes nothing');
  // the last front closes with a task still open: not ready, and it is the orchestrator's turn (section 3 does not count)
  r = run('par', 'close', 'integrator');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /stays in build \(waiting: orchestrator; sections 0 to 2 still have open tasks: 2\.1\)/);
  assert.equal(decl(par).valid, true); assert.equal(decl(par).stage, 'build'); assert.equal(decl(par).waiting, 'orchestrator'); assert.equal(decl(par).note, 'open tasks: 2.1');
  assert.equal(frontsOf(par), '', 'no fronts line when none is open'); assert.ok(!head(par).includes('fronts'));
  // everything ticked and the last front closes: review
  assert.equal(run('par', 'build', 'integrator').status, 0);
  fs.writeFileSync(par, fs.readFileSync(par, 'utf8').replace('- [ ] 2.1 b', '- [x] 2.1 b'));
  r = run('par', 'close', 'integrator', 'section', '2', 'closed');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /par build → review \(waiting: reviewer/);
  assert.equal(decl(par).stage, 'review'); assert.equal(decl(par).waiting, 'reviewer'); assert.equal(decl(par).note, 'section 2 closed'); assert.equal(frontsOf(par), '');
  assert.ok(fs.readFileSync(par, 'utf8').endsWith(SECT.replace('- [ ] 2.1 b', '- [x] 2.1 b')), 'the sections are untouched');
  // a close that comes again (a resumed agent) is not an error and moves nothing
  kept2 = fs.readFileSync(par, 'utf8');
  r = run('par', 'close', 'integrator');
  assert.equal(r.status, 0); assert.match(r.stdout, /is in "review"; no front to close/); assert.equal(fs.readFileSync(par, 'utf8'), kept2);
  // a fix round with two fronts: the note stays with the front that is left
  assert.equal(run('par', 'fix', 'builder', 'R1').status, 0); assert.equal(run('par', 'fix', 'integrator', 'R1', 'and', 'R2').status, 0);
  assert.equal(frontsOf(par), 'builder, integrator');
  r = run('par', 'close', 'integrator');
  assert.equal(r.status, 0); assert.equal(decl(par).stage, 'fix'); assert.equal(decl(par).waiting, 'builder'); assert.equal(decl(par).note, 'R1 and R2'); assert.equal(frontsOf(par), 'builder');
  assert.equal(run('par', 'close', 'builder').status, 0); assert.equal(decl(par).stage, 'review'); assert.equal(decl(par).note, '');
  // the old call still works for a round with one front and nothing open
  assert.equal(run('par', 'fix', 'builder').status, 0);
  r = run('par', 'review', 'reviewer');
  assert.equal(r.status, 0, r.stderr); assert.equal(decl(par).stage, 'review'); assert.equal(frontsOf(par), '', 'a stage that is not build or fix has no fronts');
  // a who that is not a dev is not a front; --force goes over the check; wrong calls
  assert.equal(run('par', 'build', 'orchestrator').status, 0); assert.equal(frontsOf(par), '');
  fs.writeFileSync(par, fs.readFileSync(par, 'utf8').replace('- [x] 2.1 b', '- [ ] 2.1 b'));
  assert.equal(run('par', 'review', 'reviewer').status, 3);
  assert.equal(run('--force', 'par', 'review', 'reviewer', 'task', '2.1', 'dropped').status, 0); assert.equal(decl(par).stage, 'review');
  for (const bad of [['par', 'close', 'reviewer'], ['par', 'close', 'bob'], ['par', 'close'], ['--force', 'par', 'close', 'builder', 'why']]) assert.equal(run(...bad).status, 2, `exit 2 for ${bad.join(' ')}`);
  // a fronts line somebody typed with junk in it: only known devs count
  const junk = mk('junk', '## 1. Backend\n- [x] 1.1 a\n', 'build · waiting: builder');
  fs.writeFileSync(junk, fs.readFileSync(junk, 'utf8').replace('-->\n', '-->\n<!-- fronts: builder, bob, builder -->\n'));
  assert.equal(run('junk', 'close', 'builder').status, 0); assert.equal(decl(junk).stage, 'review');

  // ---- concurrent writers --------------------------------------------------------------------------------------
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const start = (env, ...args) => { const c = spawn('bash', ['.claude/ai-team/dashboard/state.sh', ...args], { cwd: project, env: { ...process.env, ...env } }); let err = ''; c.stderr.on('data', (d) => { err += d; }); return new Promise((ok) => c.on('close', (code) => ok({ status: code, stderr: err }))); };
  const ONE = '## 1. Backend (builder)\n- [ ] 1.1 a\n- [x] 1.2 b\n';
  // a task ticked between the read and the write of state.sh is not lost
  const race = mk('race', ONE, 'build · waiting: builder');
  let slow = start({ AI_TEAM_STATE_PAUSE_S: '1' }, 'race', 'build', 'builder', 'slow', 'run');
  await sleep(400);
  fs.writeFileSync(race, fs.readFileSync(race, 'utf8').replace('- [ ] 1.1 a', '- [x] 1.1 a\n  <!-- commits: abc1234 -->'));
  r = await slow;
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(race, 'utf8'), /- \[x\] 1\.1 a\n {2}<!-- commits: abc1234 -->/, 'the edit made while state.sh ran is still there');
  assert.equal(decl(race).note, 'slow run'); assert.equal((head(race).match(/<!-- state:/g) || []).length, 1);
  // two runs at once apply one after the other: the second is judged against what the first wrote
  const two = mk('two', '## 1. Backend (builder)\n- [x] 1.1 a\n', 'build · waiting: builder');
  assert.equal(run('two', 'build', 'builder').status, 0);
  slow = start({ AI_TEAM_STATE_PAUSE_S: '1' }, 'two', 'close', 'builder');
  await sleep(400);
  assert.ok(fs.existsSync(two + '.lock'), 'the first run holds the lock');
  const second = run('two', 'validation', 'validator');      // from build this move is refused; from review it is allowed
  r = await slow;
  assert.equal(r.status, 0, r.stderr); assert.equal(second.status, 0, second.stderr);
  assert.equal(decl(two).stage, 'validation'); assert.equal((head(two).match(/<!-- state:/g) || []).length, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(two)), ['tasks.md'], 'no lock and no temporary file left');
  // a lock whose process is gone, and one held for too long, are taken over
  const lock = two + '.lock', now = () => String(Math.floor(Date.now() / 1000));
  const hold = (pid, at) => fs.writeFileSync(lock, `${pid} ${at}\n`);
  hold(2147483646, now());
  r = run('two', 'integration', 'builder'); assert.equal(r.status, 0, r.stderr); assert.equal(decl(two).stage, 'integration'); assert.ok(!fs.existsSync(lock));
  hold(process.pid, String(Number(now()) - 60));
  r = run('two', 'archived', 'queue'); assert.equal(r.status, 0, r.stderr); assert.equal(decl(two).stage, 'archived'); assert.ok(!fs.existsSync(lock));
  // a lock that is alive and recent is respected: the run waits, gives up and writes nothing
  const live = mk('live', ONE, 'build · waiting: builder');
  fs.writeFileSync(live + '.lock', `${process.pid} ${now()}\n`);
  const liveBefore = fs.readFileSync(live, 'utf8');
  r = runEnv({ AI_TEAM_STATE_WAIT_S: '1' }, 'live', 'build', 'builder');
  assert.equal(r.status, 4); assert.match(r.stderr, new RegExp(`locked by another state\\.sh \\(pid ${process.pid}\\)`));
  assert.equal(fs.readFileSync(live, 'utf8'), liveBefore); assert.ok(fs.existsSync(live + '.lock'), "another run's lock is not removed");
  fs.rmSync(live + '.lock', { recursive: true });
  // a lock nobody signed (its run died between creating and writing it) is respected while fresh, taken over once old
  fs.writeFileSync(live + '.lock', '');
  r = runEnv({ AI_TEAM_STATE_WAIT_S: '1' }, 'live', 'build', 'builder'); assert.equal(r.status, 4, 'a fresh unsigned lock is someone starting');
  const old = new Date(Date.now() - 180000); fs.utimesSync(live + '.lock', old, old);
  r = run('live', 'build', 'integrator'); assert.equal(r.status, 0, r.stderr); assert.ok(!fs.existsSync(live + '.lock'), 'an old unsigned lock is taken over');
  // a run whose lock was taken from it writes nothing and leaves the other's lock alone
  const lost = mk('lost', ONE, 'build · waiting: builder'); const lostBefore = fs.readFileSync(lost, 'utf8');
  slow = start({ AI_TEAM_STATE_PAUSE_S: '1' }, 'lost', 'build', 'integrator', 'slow');
  await sleep(400); fs.writeFileSync(lost + '.lock', `${process.pid} ${now()}\n`);
  r = await slow; assert.equal(r.status, 4); assert.match(r.stderr, /lost the lock/);
  assert.equal(fs.readFileSync(lost, 'utf8'), lostBefore); assert.ok(fs.existsSync(lost + '.lock'), 'the lock that replaced it stays');
  fs.rmSync(lost + '.lock');
  // the lock is exclusive: three fronts registering at the same instant are all recorded, every time
  for (let i = 0; i < 25; i++) {
    const many = mk(`many${i}`, ONE, 'build · waiting: orchestrator');
    const rs = await Promise.all(['builder', 'integrator', 'provisioner'].map((d) => start({}, `many${i}`, 'build', d)));
    for (const x of rs) assert.equal(x.status, 0, x.stderr);
    const fronts = (head(many).match(/<!-- fronts: (.*?) -->/) || [])[1] || '';
    assert.deepEqual(fronts.split(', ').sort(), ['builder', 'integrator', 'provisioner'], `round ${i}: no registration lost (${fronts})`);
    assert.deepEqual(fs.readdirSync(path.dirname(many)), ['tasks.md'], 'no lock left');
  }
  // a note derived in an attempt that was thrown away does not leak into the next one: the task was ticked meanwhile
  const leak = mk('leak', '## 1. Backend (builder)\n- [ ] 1.1 a\n', 'build · waiting: builder');
  assert.equal(run('leak', 'build', 'builder').status, 0);
  slow = start({ AI_TEAM_STATE_PAUSE_S: '1' }, 'leak', 'close', 'builder');
  await sleep(400); fs.writeFileSync(leak, fs.readFileSync(leak, 'utf8').replace('- [ ] 1.1', '- [x] 1.1'));
  r = await slow; assert.equal(r.status, 0, r.stderr);
  assert.equal(decl(leak).stage, 'review'); assert.ok(!/open tasks/.test(head(leak)), `no stale note: ${head(leak)}`);
  // the file is replaced in one step (a new inode, never truncated) and keeps its permissions; a link keeps pointing where it did
  fs.chmodSync(live, 0o600); const ino = fs.statSync(live).ino;
  assert.equal(run('live', 'build', 'builder').status, 0);
  assert.equal(fs.statSync(live).mode & 0o777, 0o600, 'permissions kept'); assert.notEqual(fs.statSync(live).ino, ino, 'replaced by a rename');
  const real = path.join(tmp, 'elsewhere.md'); fs.renameSync(live, real); fs.symlinkSync(real, live);
  assert.equal(run('live', 'build', 'builder', 'through', 'a', 'link').status, 0);
  assert.ok(fs.lstatSync(live).isSymbolicLink(), 'still a link'); assert.match(fs.readFileSync(real, 'utf8'), /note: through a link -->/);
  assert.deepEqual(fs.readdirSync(path.dirname(live)), ['tasks.md']);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log('✓ state line ok');
