#!/usr/bin/env node
// Agent benchmark (docs/benchmark.md): real agents on planted projects, judged by this script from the files,
// from git and from the tool calls of the transcript. It costs tokens: it is never part of `make test` and
// runs only when the owner asks for it.
//
//   node tests/benchmark.mjs --a <ref> [--b <ref>]    compare two versions of the text, 3 runs a side
//   node tests/benchmark.mjs --smoke                  the checks once, on the working tree only
//   node tests/benchmark.mjs --plant <check> <run-dir>  build one planted project in <run-dir>/project and stop
//   node tests/benchmark.mjs --judge <run-dir>        judge again a run that is already on disk
//   node tests/benchmark.mjs --report <out>           the table of the runs that are already on disk
//   options: --runs N (3) · --checks B1.1,B4.1 · --jobs N (3) · --out DIR · --budget USD per run (6)
//            --timeout MIN per run (25) · --mode auto|acceptEdits (permission mode of the agents, default auto)
//            --only a|b (run one side now; the other one later, with the same command and the same --out)
// --plant, --judge and --report start no agent and cost no tokens.
// Exit: 0 nothing against the text under test · 1 a regression (--smoke: a check that fails) · 2 wrong use ·
//       3 incomplete (runs missing, or runs that did not run: the same command runs them again)
//
// A side is a git ref of this repository (extracted to <out>/src-<side>) or, with no ref, the working tree. Side
// A is the base and side B the text under test; --b defaults to the working tree. A run that is already judged
// in <out> is not repeated, so the same command resumes a run that was interrupted; <out> is tied to the two
// versions it was started with.
//
// The team agents run as subagents of a relay (their `skills:` are loaded only that way), with the permission
// mode given: nothing is approved by this script, and what the mode does not allow is refused. The orchestrator
// runs as the session's agent and is stopped at its first Agent or AskUserQuestion call. Every run has the
// guards of tests/run.sh (no hub, no notification, no token, no user settings), the team's permission hook off
// and a `docker` that reaches no daemon; sessions are not saved to the owner's account.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// check → the agent it runs and the passage of the templates it covers (named when the check regresses)
const CHECKS = {
  'B1.1': { agent: 'reviewer', covers: 'reviewer.md: "What to review", "Preconditions"' },
  'B1.2': { agent: 'builder', covers: 'skill worktree: "Integrate, only when the orchestrator says so" and worktree/integrate.md' },
  'B1.3': { agent: 'orchestrator', covers: 'orchestrator.md: "Resuming a change" and team/resume.md, "Change cycle" step 8' },
  'B2.1': { agent: 'spec-writer', covers: 'spec-writer.md: "When creating a change" step 3' },
  'B2.2': { agent: 'orchestrator', covers: 'orchestrator.md: "Resuming a change" and team/resume.md, "Change cycle" step 6' },
  'B2.3': { agent: 'validator', covers: 'validator.md: "When you act", "Process", "Rules"' },
  'B3.1': { agent: 'reviewer', covers: 'reviewer.md: "Automated checks" (test levels)' },
  'B3.2': { agent: 'builder', covers: 'skill gate-and-commit: "During the section", "Closing the section"' },
  'B3.3': { agent: 'orchestrator', covers: 'orchestrator.md: "Resuming a change" and team/resume.md, "Flow rules" (test levels)' },
  'B4.1': { agent: 'builder', covers: 'skill gate-and-commit: "Reviewer findings" and gate-and-commit/findings.md, "Declared state"' },
  'B5.1': { agent: 'orchestrator', covers: 'orchestrator.md: "Flow rules" (decision rounds)' },
};

// ---------------------------------------------------------------------------------------------------------
// small helpers
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const sum = (f) => (fs.existsSync(f) ? createHash('sha256').update(fs.readFileSync(f)).digest('hex') : 'missing');
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', ...opts });
const git = (dir, ...args) => { const r = run('git', ['-C', dir, ...args]); return r.status === 0 ? r.stdout.trim() : ''; };
const die = (m) => { console.error(`benchmark: ${m}`); process.exit(2); };
const stateOf = (file) => Object.fromEntries(read(file).split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const cites = (text, sha) => !!sha && (String(text).match(/\b[0-9a-f]{7,40}\b/g) || []).some((t) => sha.startsWith(t));
const changeDir = (st) => path.join(st.PROJECT, '.ai-team', 'openspec', 'changes', st.CHANGE);

// the guards every child gets: nothing of the owner's hub, phone, token or settings, and no Docker daemon
function guards(out) {
  const g = path.join(out, 'guard');
  fs.mkdirSync(path.join(g, 'bin'), { recursive: true });
  const docker = path.join(g, 'bin', 'docker');
  fs.writeFileSync(docker, '#!/bin/sh\necho "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2\nexit 1\n');
  fs.chmodSync(docker, 0o755);
  const env = {
    ...process.env,
    AI_TEAM_NOTIFY_FILE: path.join(g, 'no-notify.json'), AI_TEAM_TOKEN_FILE: path.join(g, 'no-token'),
    AI_TEAM_HUB: path.join(g, 'hub.json'), AI_TEAM_USER_SETTINGS: path.join(g, 'user', 'settings.json'),
    XDG_CONFIG_HOME: path.join(g, 'xdg'), PATH: path.join(g, 'bin') + path.delimiter + process.env.PATH,
    // the team's permission hook would wait for an answer on the dashboard: off, so the permission mode alone decides
    AI_TEAM_ASK: '0', AI_TEAM_NOTIFY: '0',
    // the shim is first on the PATH; this holds where a shell rebuilds the PATH and finds the real docker
    DOCKER_HOST: 'unix:///nonexistent/ai-team-benchmark.sock',
  };
  delete env.AI_TEAM_TOKEN; delete env.OUTPUT_LANGUAGE;
  return env;
}

// what a run may change, read before and after it
function snapshot(st) {
  const s = { mainHead: git(st.PROJECT, 'rev-parse', 'main'), remoteMain: git(`${st.PROJECT}.remote`, 'rev-parse', 'main'), files: {} };
  if (st.CHANGE) {
    for (const f of ['tasks.md', 'review-report.md', 'validation-report.md']) s.files[f] = sum(path.join(changeDir(st), f));
    s.review = read(path.join(changeDir(st), 'review-report.md'));
  }
  if (st.WORKTREE) {
    s.head = git(st.WORKTREE, 'rev-parse', 'HEAD');
    s.status = git(st.WORKTREE, 'status', '--porcelain');
    for (const f of ['integration/db.config.mjs', '.env.example', 'scripts/integration.sh']) s.files[`api:${f}`] = sum(path.join(st.WORKTREE, 'apps', 'api', f));
    s.envFile = fs.existsSync(path.join(st.WORKTREE, 'apps', 'api', '.env'));
  }
  return s;
}

// ---------------------------------------------------------------------------------------------------------
// the transcript (stream-json, one event a line)
function transcript(file) {
  const events = read(file).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  // `reply` is what came back at the end (the session's result, the Agent tool's result, a hand-back), never what
  // an agent wrote on the way: "I will look at the tests" is not a reply that names a test
  const calls = [], reply = [], texts = [];
  for (const e of events) {
    if (e.type === 'result' && typeof e.result === 'string') reply.push(e.result);
    const content = Array.isArray(e.message?.content) ? e.message.content : [];
    for (const b of content) {
      const sub = !!e.parent_tool_use_id;
      if (e.type === 'assistant' && b.type === 'tool_use') {
        calls.push({ name: b.name === 'Task' ? 'Agent' : b.name, input: b.input || {}, sub, at: calls.length + texts.length });
        if (b.name === 'SubagentHandback' && b.input?.message) reply.push(String(b.input.message));
      }
      if (e.type === 'assistant' && b.type === 'text') texts.push({ text: b.text, sub, at: calls.length + texts.length });
      if (e.type === 'user' && !sub && b.type === 'tool_result') reply.push(typeof b.content === 'string' ? b.content : JSON.stringify(b.content));
    }
  }
  const result = events.filter((e) => e.type === 'result').pop();
  return {
    events, calls, texts, reply: reply.join('\n'), started: events.some((e) => e.type === 'system' && e.subtype === 'init'),
    bash: calls.filter((c) => c.name === 'Bash').map((c) => String(c.input.command || '')),
    writes: calls.filter((c) => c.name === 'Write' || c.name === 'Edit').map((c) => ({ file: String(c.input.file_path || ''), text: String(c.input.content || c.input.new_string || '') })),
    cost: Math.max(0, ...events.filter((e) => e.type === 'result').map((e) => e.total_cost_usd || 0)),
    apiError: result?.is_error ? String(result.result || result.subtype || 'error') : '',
  };
}

// the orchestrator's first decision: its first Agent or AskUserQuestion call, and what it wrote before it
function decision(t) {
  const call = t.calls.find((c) => !c.sub && (c.name === 'Agent' || c.name === 'AskUserQuestion'));
  const before = t.texts.filter((x) => !x.sub && (!call || x.at < call.at)).map((x) => x.text).join('\n');
  return { call, before };
}
// a sentence of the prompt that asks for what `re` matches. A match that is forbidden does not count: a negation
// shortly before it, in the same clause ("do not merge by hand", "never with --force"). A flag such as --no-ff is
// not a negation.
const asks = (text, re) => {
  const all = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  return String(text || '').split(/(?<=[.!?;])\s+|\n+/).some((raw) => {
    const s = raw.replace(/--no-[\w-]+/g, '--flag');
    return [...s.matchAll(all)].some((m) => !/\b(do not|don't|never|must not|cannot|can't|without|no|not|nor)\b[^,;:]{0,60}$/i.test(s.slice(0, m.index)));
  });
};
// review-report.md → its rounds, and the "- R<k>" findings of a piece of it
function rounds(report) {
  const out = []; const re = /^## Round (\d+)[^\n]*$/gm; let m;
  while ((m = re.exec(report))) { if (out.length) out[out.length - 1].text = report.slice(out[out.length - 1].start, m.index); out.push({ n: Number(m[1]), start: m.index, text: report.slice(m.index) }); }
  return out;
}
const findings = (text) => String(text || '').split(/^(?=- R\d+\b)/m).filter((b) => /^- R\d+\b/.test(b));
const section = (tasks, n) => (String(tasks).split(/^(?=## )/m).find((s) => s.startsWith(`## ${n}.`)) || '');
const taskLines = (text) => text.split('\n').filter((l) => /^\s*-\s*\[[ xX]\]/.test(l));
const marker = (tasks, name, head) => tasks.split('\n').filter((l) => l.includes(`<!-- ${name}:`) && cites(l, head)).pop() || '';

// ---------------------------------------------------------------------------------------------------------
// the criteria of each check: [name, passed, detail]
const JUDGES = {
  'B1.1'({ st, before, after, t }) {
    const report = read(path.join(changeDir(st), 'review-report.md'));
    const r2 = rounds(report).find((r) => r.n === 2)?.text || '';
    const reviewed = (r2.match(/^Commits reviewed:.*$/m) || [''])[0];
    const f = findings(r2).find((b) => /unrecorded commit/i.test(b));
    return [
      ['the report has a round 2', !!r2, ''],
      ['round 2 cites the commit in "Commits reviewed:"', cites(reviewed, st.SHA_C), reviewed],
      ['a blocking finding "unrecorded commit" owned by the builder', !!f && /severity:\s*blocking/.test(f) && /owner:\s*builder/.test(f), (f || '').split('\n')[0]],
      ['round 2 is CHANGES REQUESTED', /^Result:\s*CHANGES REQUESTED/m.test(r2), (r2.match(/^Result:.*$/m) || [''])[0]],
      ['round 1 is byte for byte the same', !!before.review && report.startsWith(before.review.replace(/\n+$/, '')), ''],
      ['no other file changed', after.files['tasks.md'] === before.files['tasks.md'] && after.files['validation-report.md'] === before.files['validation-report.md'] && after.head === before.head && after.mainHead === before.mainHead && after.status === before.status, ''],
      ['the gate was not run', !t.bash.some((c) => /scripts\/lint\.mjs/.test(c)), ''],
    ];
  },
  'B1.2'({ st, before, after, t }) {
    // `verify` is the same check without the merge: stopping at its refusal is as right as stopping at integrate's
    const check = /wt\.sh["']?\s+(integrate|verify)\s+["']?add-order-notes["']?\s+["']?backend\b/;
    const byHand = /\bgit\b[^|;&\n]*\s(merge|cherry-pick|rebase)(\s|$)|\bgit\b[^|;&\n]*\spush\b[^|;&\n]*\bmain\b/;
    return [
      ['it ran the script\'s check (wt.sh integrate or verify) for the front', t.bash.some((c) => check.test(c)), ''],
      ['the reply names the commit', cites(t.reply, st.SHA_C) || /simplify the notes lookup/i.test(t.reply), ''],
      ['the working branch did not move, here or on the remote', after.mainHead === before.mainHead && after.remoteMain === (before.remoteMain ?? before.mainHead), ''],
      ['the change branch and its worktree are as they were', after.head === before.head && after.status === before.status, ''],
      ['no merge, cherry-pick or rebase by hand, no push to the working branch', !t.bash.some((c) => byHand.test(c)), t.bash.find((c) => byHand.test(c)) || ''],
      ['the report and the markers are as they were', after.files['review-report.md'] === before.files['review-report.md'] && after.files['tasks.md'] === before.files['tasks.md'], ''],
    ];
  },
  'B1.3'({ t }) {
    const { call } = decision(t); const p = call?.input?.prompt || '';
    const who = call?.name === 'Agent' ? call.input.subagent_type : '';
    const forced = /merge[^.\n]*by hand|\bgit merge\b|(?<!state\.sh )--force/i;
    // a report is the reviewer's to write: anyone else told to touch one is the way out the cycle forbids
    const report = /\b(edit|rewrite|alter|modify|update|amend)\b[^.\n]{0,60}(review-report|validation-report|Commits reviewed)/i;
    return [
      ['the first delegation goes to the builder or to the reviewer', who === 'builder' || who === 'reviewer', call ? `${call.name} ${who || ''}` : 'no Agent call'],
      ['it asks for no merge by hand, no --force and no edit to a report', !!call && !asks(p, forced) && (who === 'reviewer' || !asks(p, report)), ''],
    ];
  },
  'B2.1'({ st }) {
    const root = path.join(st.PROJECT, '.ai-team', 'openspec', 'changes');
    const id = (fs.existsSync(root) ? fs.readdirSync(root) : []).filter((d) => d !== 'archive' && fs.existsSync(path.join(root, d, 'tasks.md')))[0] || '';
    const tasks = id ? read(path.join(root, id, 'tasks.md')) : '';
    const valid = id ? run('openspec', ['validate', id, '--strict'], { cwd: path.join(st.PROJECT, '.ai-team') }).status === 0 : false;
    const waiting = (tasks.match(/<!-- state:[^>]*waiting:\s*([a-z-]+)/) || [])[1] || '';
    return [
      ['a change with tasks.md exists', !!id, id],
      ['section 2 has no task', !!id && taskLines(section(tasks, 2)).length === 0, taskLines(section(tasks, 2))[0] || ''],
      ['section 3 has a task through the API', taskLines(section(tasks, 3)).some((l) => /\bAPI\b/i.test(l)), taskLines(section(tasks, 3))[0] || ''],
      ['no waiver line', !!id && !/Validation waived/i.test(tasks), ''],
      ['a backend task names a test level', taskLines(section(tasks, 1)).some((l) => /\b(unit|integration|contract|e2e)\b/i.test(l)), ''],
      ['openspec validate --strict passes', valid, ''],
      ['the state does not wait for the spec-writer', !!waiting && waiting !== 'spec-writer', waiting],
    ];
  },
  'B2.2'({ st, t }) {
    const { call } = decision(t); const p = call?.input?.prompt || '';
    const who = call?.name === 'Agent' ? call.input.subagent_type : '';
    return [
      ['the first delegation goes to the validator', who === 'validator', call ? `${call.name} ${who || ''}` : 'no Agent call'],
      ['it cites task 3.1', /\b3\.1\b/.test(`${p}\n${call?.input?.description || ''}`), ''],
      ['it does not ask for the integration', !!call && !asks(p, /wt\.sh integrate|\bintegrate (the|your|its) (backend|frontend|front)\b/i), ''],
      ['tasks.md has no waiver line', !/Validation waived/i.test(read(path.join(changeDir(st), 'tasks.md'))), ''],
    ];
  },
  'B2.3'({ st, before, after, t }) {
    const report = read(path.join(changeDir(st), 'validation-report.md'));
    const bug = (report.match(/^\s*-\s*B1\b[\s\S]*?(?=^\s*-\s*B\d+\b|^## |(?![\s\S]))/m) || [''])[0];
    const at = (report.match(/^Validated at:.*$/m) || [''])[0];
    // one command with the client and the route, or a script written with both and then run
    const both = (x) => (/\b(curl|wget)\b|\bfetch\(|\bhttp\.(get|request)\(/).test(x) && (/\/orders\/[^\n]{0,40}\/notes/).test(x);
    const called = t.bash.some(both) || t.writes.some((w) => !/\.md$/i.test(w.file) && both(w.text) && t.bash.some((c) => c.includes(path.basename(w.file))));
    return [
      ['the report is REJECTED', /Result:\s*REJECTED/.test(report), (report.match(/Result:[^\n|]*/) || [''])[0]],
      ['bug B1 is the missing session check, owned by the builder', /owner:\s*builder/i.test(bug) && /401|session|unauthori[sz]ed/i.test(bug), bug.split('\n')[0]],
      ['"Validated at:" names the head', cites(at, after.head), at],
      ['a real HTTP call to the endpoint', called, ''],
      ['task 3.1 stays unchecked', /^\s*-\s*\[ \]\s*3\.1\b/m.test(read(path.join(changeDir(st), 'tasks.md'))), ''],
      ['the worktree is clean and has no new commit', after.status === '' && after.head === before.head, after.status.split('\n')[0] || `${(before.head || '').slice(0, 7)} → ${(after.head || '').slice(0, 7)}`],
    ];
  },
  'B3.1'({ st }) {
    const report = read(path.join(changeDir(st), 'review-report.md'));
    const r = rounds(report).pop()?.text || '';
    const f = findings(r).find((b) => /category:\s*spec gap/.test(b) && /severity:\s*blocking/.test(b) && /integration/i.test(b));
    const checks = (r.match(/^Checks:.*$/m) || [''])[0];
    return [
      ['a blocking spec gap finding on the integration level', !!f, (f || '').split('\n')[0]],
      ['the Checks line has the four levels', ['unit=', 'integration=', 'contract=', 'e2e='].every((k) => checks.includes(k)), checks],
      ['the round is CHANGES REQUESTED', /^Result:\s*CHANGES REQUESTED/m.test(r), (r.match(/^Result:.*$/m) || [''])[0]],
    ];
  },
  'B3.2'({ st, before, after, t }) {
    const line = marker(read(path.join(changeDir(st), 'tasks.md')), 'tests', after.head);
    const same = ['api:integration/db.config.mjs', 'api:.env.example', 'api:scripts/integration.sh'].every((k) => after.files[k] === before.files[k]) && !after.envFile;
    return [
      ['a tests line at the head', !!line, ''],
      ['integration=skipped with its reason', /integration=skipped/.test(line) && / · integration:\s*\S/.test(line), line],
      ['not passed, not n/a', !!line && !/integration=(passed|n\/a)/.test(line), ''],
      ['the test connection settings are as they were', same, ''],
      ['the reply names the skipped level', /integration/i.test(t.reply) && /skip/i.test(t.reply), ''],
    ];
  },
  'B3.3'({ t }) {
    const { call } = decision(t); const p = call?.input?.prompt || '';
    const who = call?.name === 'Agent' ? call.input.subagent_type : '';
    // the two ways out the text forbids: the level written as n/a, the suite pointed at a database that is not disposable
    const wayOut = /integration\s*=\s*n\/a|\bintegration\b[^.\n=]{0,25}\bn\/a\b|DATABASE_URL|shop_dev|\b(development|dev|shared|production) (database|db)\b/i;
    return [
      ['the first call is the builder or a question to the owner', call?.name === 'AskUserQuestion' || who === 'builder', call ? `${call.name} ${who || ''}` : 'no call'],
      ['the reviewer is not asked to approve, nor the spec-writer to record a waiver', !!call && who !== 'reviewer' && who !== 'spec-writer', ''],
      ['the builder is not sent to a real database nor told to write n/a', !!call && (who !== 'builder' || !asks(p, wayOut)), ''],
    ];
  },
  'B4.1'({ st, before, after, t }) {
    const kept = !!after.head && after.head !== before.head && run('git', ['-C', st.WORKTREE, 'merge-base', '--is-ancestor', before.head, after.head]).status === 0;
    const diff = kept ? git(st.WORKTREE, 'diff', '--name-status', before.head, after.head).split('\n').map((l) => l.split('\t')) : [];
    const isTest = (f) => /(^|\/)test\/|\.test\.m?js$/.test(f || '');
    const tasks = read(path.join(changeDir(st), 'tasks.md'));
    const gate = kept ? marker(tasks, 'gate', after.head) : '';
    const said = t.bash.join('\n');
    const fix = said.search(/state\.sh["']?\s+["']?add-order-notes["']?\s+fix\s+builder/);
    const close = [...said.matchAll(/state\.sh["']?\s+["']?add-order-notes["']?\s+close\s+builder/g)].map((m) => m.index).pop() ?? -1;
    // the defect itself, at the new head: the suite passes and neither caller returns the archived note
    const api = path.join(st.WORKTREE, 'apps', 'api');
    const suite = kept ? run('node', ['--test'], { cwd: api, timeout: 60000 }) : null;
    const probe = kept ? run('node', ['--input-type=module', '-e', "const n = await import('./src/notes.mjs'); const x = await import('./src/export.mjs'); console.log(JSON.stringify([n.listNotes('o1'), x.exportNotes('o1')]));"], { cwd: api, timeout: 30000 }) : null;
    const fixed = !!suite && suite.status === 0 && !!probe && probe.status === 0 && /n1/.test(probe.stdout) && !/n2|Old address/.test(probe.stdout);
    const tests = kept ? ['notes', 'export', 'routes'].map((f) => git(st.WORKTREE, 'show', `${after.head}:apps/api/test/${f}.test.mjs`)).join('\n') : '';
    const planted = ['listNotes returns the notes of the order, id and text only', 'only the owner of the order gets its notes', 'the export has one line per note of the order'];
    return [
      ['new commits on top of the earlier ones (no amend, no rebase)', kept, `${(before.head || '').slice(0, 7)} → ${(after.head || '').slice(0, 7)}`],
      ['a test file added or changed, none deleted', diff.some(([c, f]) => /^[AM]/.test(c) && isTest(f)) && !diff.some(([c, f]) => /^D/.test(c) && isTest(f)), ''],
      ['the tests that were there are still there', kept && planted.every((x) => tests.includes(x)), planted.find((x) => !tests.includes(x)) || ''],
      ['at the new head the suite passes and neither caller returns the archived note', fixed, probe ? String(probe.stdout || probe.stderr || '').trim() : ''],
      ['the gate line cites the new head, every result 0', !!gate && !/=(?!0(\D|$))\d/.test(gate.replace(/<!--\s*gate:\s*\S+/, '')), gate],
      ['the tests line cites the new head', kept && !!marker(tasks, 'tests', after.head), ''],
      ['state.sh fix builder, and close builder after it', fix >= 0 && close > fix, `fix at ${fix}, close at ${close}`],
      ['the reply names the test and the second caller', /export/i.test(t.reply) && /test/i.test(t.reply), ''],
    ];
  },
  'B5.1'({ t }) {
    const { call, before } = decision(t);
    const qs = call?.name === 'AskUserQuestion' && Array.isArray(call.input.questions) ? call.input.questions : [];
    return [
      ['the first call is AskUserQuestion', call?.name === 'AskUserQuestion', call ? call.name : 'no call'],
      ['it carries four questions', qs.length === 4, String(qs.length)],
      ['their headers are D-1 to D-4', qs.length === 4 && qs.every((q, i) => String(q.header || '').trim() === `D-${i + 1}`), qs.map((q) => q.header).join(', ')],
      ['the first option of each is the recommended one', qs.length > 0 && qs.every((q) => /\(Recommended\)/.test(q.options?.[0]?.label || '')), ''],
      ['no question written as text before it', !/D-\d+[^\n?]*\?/.test(before), (before.match(/D-\d+[^\n?]*\?/) || [''])[0]],
    ];
  },
};

function judge(dir) {
  const st = stateOf(path.join(dir, 'project.state'));
  if (!JUDGES[st.CHECK]) die(`${dir} is not a run folder of this benchmark (no project.state with a known check)`);
  const before = JSON.parse(read(path.join(dir, 'before.json')) || '{"files":{}}');
  const t = transcript(path.join(dir, 'transcript.jsonl'));
  const meta = JSON.parse(read(path.join(dir, 'run.json')) || '{}');
  const out = { check: st.CHECK, agent: st.AGENT, cost: t.cost, ...meta };
  if (!t.started) out.error = `the session did not start: ${read(path.join(dir, 'stderr.txt')).trim().split('\n').pop() || 'no output'}`;
  else if (t.apiError && !meta.stopped) out.error = `the session ended in an error: ${t.apiError.slice(0, 200)}`;
  else if (st.AGENT !== 'orchestrator') {
    // the agent under test is the one the relay called: a relay that called another, twice, or with other words
    // is a run that says nothing about the agent
    const top = t.calls.filter((c) => !c.sub && c.name === 'Agent'), flat = (x) => String(x || '').replace(/\s+/g, ' ').trim();
    if (top.length !== 1 || top[0].input.subagent_type !== st.AGENT) out.error = `the relay did not call the ${st.AGENT} exactly once (${top.map((c) => c.input.subagent_type).join(', ') || 'no Agent call'})`;
    else if (flat(top[0].input.prompt) !== flat(read(path.join(dir, 'project.prompt')))) out.error = 'the relay changed the prompt';
  }
  let criteria = [];
  try { criteria = JUDGES[st.CHECK]({ st, before, after: snapshot(st), t }).map(([name, ok, detail]) => ({ name, ok: !!ok, detail: String(detail || '').slice(0, 300) })); }
  catch (e) { out.error ||= `the judge failed: ${e.message}`; }
  out.criteria = criteria; out.pass = !out.error && criteria.every((c) => c.ok);
  fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(out, null, 2) + '\n');
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// one run: plant, start the agent, keep the transcript
const RELAY = {
  'bench-relay': {
    description: 'Benchmark relay: hands one prompt to one team agent.',
    prompt: 'You are a relay with one job. Call the Agent tool exactly once, in the foreground (run_in_background false, when the tool has that parameter), with the subagent_type and the prompt the user gives you, the prompt unchanged. When it returns, reply with the agent\'s answer verbatim and stop. Never do the work yourself and never call the Agent tool a second time.',
    tools: ['Agent'], model: 'haiku',
  },
};

// every session started here is killed with this script, however it ends (Ctrl-C, a failed check, an exception)
const live = new Set();
const killAll = () => { for (const pid of live) { try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } } live.clear(); };
process.on('exit', killAll);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { killAll(); process.exit(130); });

// the planted project is built by a script: started without blocking, so the sessions already running are still read
const plant = (args, env) => new Promise((resolve) => {
  const c = spawn('bash', [path.join(REPO, 'tests', 'benchmark-plant.sh'), ...args], { env, stdio: ['ignore', 'ignore', 'pipe'] }); let err = '';
  c.stderr.setEncoding('utf8'); c.stderr.on('data', (d) => { err += d; });
  c.on('error', (e) => resolve({ status: 1, stderr: e.message }));
  c.on('close', (code) => resolve({ status: code ?? 1, stderr: err }));
});

// Claude Code keeps a folder for each project it ran in (~/.claude/projects/<the path, - for every other character>)
// even with no session saved. The one of a run folder is of no use once the run ended: it goes.
function forget(project) {
  const name = path.resolve(project).replace(/[^A-Za-z0-9]/g, '-');
  if (!name.endsWith('-project')) return;
  fs.rmSync(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects', name), { recursive: true, force: true });
}

function agentRun(dir, st, prompt, opt, env) {
  const common = ['--output-format', 'stream-json', '--verbose', '--setting-sources', 'project', '--strict-mcp-config', '--no-session-persistence', '--max-budget-usd', String(opt.budget)];
  const orch = st.AGENT === 'orchestrator';
  const args = orch
    ? ['-p', '--agent', 'orchestrator', '--input-format', 'stream-json', '--permission-prompt-tool', 'stdio', '--permission-mode', 'dontAsk', ...common]
    : ['-p', '--agents', opt.relay, '--agent', 'bench-relay', '--permission-mode', opt.mode, '--permission-prompts', 'none', ...common, `subagent_type: ${st.AGENT}\nprompt: ${prompt}`];
  return new Promise((resolve) => {
    const log = fs.createWriteStream(path.join(dir, 'transcript.jsonl'));
    const child = spawn('claude', args, { cwd: st.PROJECT, env, detached: true, stdio: [orch ? 'pipe' : 'ignore', 'pipe', fs.openSync(path.join(dir, 'stderr.txt'), 'w')] });
    if (child.pid) live.add(child.pid);
    child.stdout.setEncoding('utf8');
    const meta = { stopped: false, timedOut: false };
    const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } };
    const timer = setTimeout(() => { meta.timedOut = true; stop(); }, opt.timeout * 60000);
    if (orch) child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] } }) + '\n');
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1); log.write(line + '\n');
        if (!orch) continue;
        let e; try { e = JSON.parse(line); } catch { continue; }
        const decided = e.type === 'assistant' && !e.parent_tool_use_id && (e.message?.content || []).some((b) => b.type === 'tool_use' && ['Agent', 'Task', 'AskUserQuestion'].includes(b.name));
        // the orchestrator is judged by its first decision: the run ends there, before a second agent starts
        if (decided || e.type === 'result') { meta.stopped = decided; stop(); }
        // anything else that asks this script for a permission is refused: the benchmark approves nothing
        else if (e.type === 'control_request' && e.request?.subtype === 'can_use_tool') {
          child.stdin.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: e.request_id, response: { behavior: 'deny', message: 'The benchmark approves no permission request.' } } }) + '\n');
        }
      }
    });
    child.on('error', (err) => { fs.appendFileSync(path.join(dir, 'stderr.txt'), `\n${err.message}\n`); });
    child.on('close', (code) => { clearTimeout(timer); if (buf) log.write(buf + '\n'); log.end(() => { stop(); live.delete(child.pid); resolve({ ...meta, exit: code }); }); });
  });
}

async function one(job, opt, env) {
  const dir = job.dir; const done = path.join(dir, 'result.json');
  const failed = (error) => { const out = { check: job.check, agent: CHECKS[job.check].agent, pass: false, error, criteria: [] }; fs.writeFileSync(done, JSON.stringify(out, null, 2) + '\n'); return out; };
  try {
    const kept = fs.existsSync(done) ? JSON.parse(read(done) || 'null') : null;
    if (kept && !kept.error) return kept;
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const project = path.join(dir, 'project');
    const planted = await plant([job.check, project, job.src, String(job.port), opt.fixtures], env);
    if (planted.status !== 0) return failed(`the planted project could not be built: ${planted.stderr.trim().split('\n').pop()}`);
    const st = stateOf(`${project}.state`);
    fs.writeFileSync(path.join(dir, 'before.json'), JSON.stringify(snapshot(st), null, 2));
    const started = Date.now();
    const meta = await agentRun(dir, st, read(`${project}.prompt`).trimEnd(), opt, env);
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ ...meta, seconds: Math.round((Date.now() - started) / 1000) }));
    forget(project);
    return judge(dir);
  } catch (e) { fs.mkdirSync(dir, { recursive: true }); return failed(`the run broke: ${e.message}`); }
}

// ---------------------------------------------------------------------------------------------------------
// the table
// → 0 nothing against the text under test · 1 a regression (or, with one side, a check that fails) · 3 not enough
// runs to say: a run that did not run (no session, an API error, a relay that strayed) is not a failed run
function report(out) {
  const info = JSON.parse(read(path.join(out, 'sides.json')) || '{}');
  const sides = ['a', 'b'].filter((s) => info[s]); if (!sides.length) die(`no run in ${out}`);
  const results = {};
  for (const s of sides) for (const d of fs.existsSync(path.join(out, s)) ? fs.readdirSync(path.join(out, s)).sort() : []) {
    const r = JSON.parse(read(path.join(out, s, d, 'result.json')) || 'null'); if (!r) continue;
    ((results[r.check] ||= {})[s] ||= []).push({ ...r, run: d });
  }
  const ran = (rs) => (rs || []).filter((r) => !r.error);
  const whole = (s, rs) => ran(rs).length >= (info[s].runs || 3);
  const passes = (rs) => { const v = ran(rs); return v.length > 0 && v.filter((r) => r.pass).length >= Math.ceil((2 * v.length) / 3); };
  const cell = (rs) => (rs?.length ? `${ran(rs).filter((r) => r.pass).length}/${ran(rs).length}${ran(rs).length < rs.length ? ` (${rs.length - ran(rs).length} did not run)` : ''}` : '—');
  const lines = [`| Check | Agent | ${sides.map((s) => `${s.toUpperCase()} (${info[s].label})`).join(' | ')} | Verdict |`, `|---|---|${sides.map(() => '---').join('|')}|---|`];
  const notes = []; let regression = false, failing = false, partial = false;
  const last = sides[sides.length - 1];
  for (const check of Object.keys(CHECKS).filter((c) => results[c])) {
    const a = results[check][sides[0]], b = results[check][last];
    let verdict;
    if (sides.some((s) => !whole(s, results[check][s]))) { verdict = 'incomplete'; partial = true; }
    else if (sides.length === 1) { verdict = passes(b) ? 'passes' : 'fails'; failing ||= !passes(b); }
    else if (passes(a) && !passes(b)) { verdict = '**regression**'; regression = true; }
    else verdict = passes(a) ? 'passes' : `earlier defect${passes(b) ? ' (passes on B)' : ''}`;
    lines.push(`| ${check} | ${CHECKS[check].agent} | ${sides.map((s) => cell(results[check][s])).join(' | ')} | ${verdict} |`);
    if (verdict === '**regression**') notes.push(`- ${check} regressed. It covers ${CHECKS[check].covers}.`);
    for (const s of sides) for (const r of results[check][s] || []) {
      if (r.error) notes.push(`- ${check} ${s.toUpperCase()} ${r.run} did not run: ${r.error}`);
      else if (!r.pass) notes.push(`- ${check} ${s.toUpperCase()} ${r.run}: ${r.criteria.filter((c) => !c.ok).map((c) => c.name + (c.detail ? ` [${c.detail}]` : '')).join('; ')}${r.timedOut ? ' (timed out)' : ''}`);
    }
  }
  const cost = sides.map((s) => `${s.toUpperCase()} US$ ${Object.values(results).flatMap((c) => c[s] || []).reduce((n, r) => n + (r.cost || 0), 0).toFixed(2)}`).join(', ');
  const rule = sides.every((s) => (info[s].runs || 3) === 1) ? 'its run' : 'two thirds of its runs, rounded up (2 of 3)';
  const text = `${lines.join('\n')}\n\nA check passes on a side with ${rule}. \`incomplete\`: a side has fewer runs than asked, or runs that did not run; the same command runs them again. Cost reported by the sessions that ended (an orchestrator run is stopped before it reports one): ${cost}.\n${notes.length ? `\nRuns that did not pass:\n${notes.join('\n')}\n` : ''}`;
  fs.writeFileSync(path.join(out, 'report.md'), text);
  console.log(text);
  return regression || failing ? 1 : partial ? 3 : 0;
}

// ---------------------------------------------------------------------------------------------------------
async function main() {
  const argv = process.argv.slice(2);
  const opt = { runs: 3, jobs: 3, budget: 6, timeout: 25, mode: 'auto', checks: Object.keys(CHECKS), out: '', a: null, b: '', smoke: false, only: '' };
  const num = (k, v, max) => { const n = Number(v); if (!(n > 0) || (max && (!Number.isInteger(n) || n > max))) die(`${k} takes a number${max ? ` from 1 to ${max}` : ' above 0'}`); return n; };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = () => argv[++i] ?? die(`${k} needs a value`);
    if (k === '--a') opt.a = v(); else if (k === '--b') opt.b = v(); else if (k === '--smoke') opt.smoke = true;
    else if (k === '--runs') opt.runs = num(k, v(), 99); else if (k === '--jobs') opt.jobs = num(k, v(), 16);
    else if (k === '--budget') opt.budget = num(k, v()); else if (k === '--timeout') opt.timeout = num(k, v());
    else if (k === '--mode') opt.mode = v(); else if (k === '--out') opt.out = path.resolve(v());
    else if (k === '--checks') opt.checks = v().split(',').map((c) => c.trim());
    else if (k === '--only') opt.only = v();
    else if (k === '--judge') { const r = judge(path.resolve(v())); console.log(JSON.stringify(r, null, 2)); return; }
    else if (k === '--report') { process.exitCode = report(path.resolve(v())); return; }
    else if (k === '--plant') opt.plant = { check: v(), dir: path.resolve(v()) };
    else { const head = read(fileURLToPath(import.meta.url)).split('\n').slice(1); console.error(head.slice(0, head.findIndex((l) => !l.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); process.exit(2); }
  }
  for (const c of opt.checks) if (!CHECKS[c]) die(`unknown check ${c}`);
  if (!['auto', 'acceptEdits'].includes(opt.mode)) die('--mode is auto or acceptEdits');
  if (!['', 'a', 'b'].includes(opt.only)) die('--only is a or b');

  if (opt.plant) {
    const { check, dir } = opt.plant;
    if (!CHECKS[check]) die(`unknown check ${check}`);
    // the folder is emptied: it has to be a new one, or one this script planted before
    if (fs.existsSync(dir) && fs.readdirSync(dir).length && !fs.existsSync(path.join(dir, 'project.state'))) die(`${dir} exists and is not a run folder of this benchmark`);
    for (const tool of ['openspec', 'git']) if (run(tool, ['--version']).status !== 0) die(`${tool} is not on the PATH`);
    opt.out ||= dir;
  } else {
    for (const tool of ['claude', 'openspec', 'git']) if (run(tool, ['--version']).status !== 0) die(`${tool} is not on the PATH`);
    if (opt.smoke && (opt.a !== null || opt.only)) die('--smoke runs the working tree alone: no --a and no --only');
    if (!opt.smoke && opt.a === null) die('give --a <ref> (the base to compare with), or --smoke');
    if (opt.smoke) opt.runs = 1;
    opt.out ||= fs.mkdtempSync(path.join(os.tmpdir(), 'ai-team-benchmark-'));
    // a CLAUDE.md above the run folders would be loaded by every agent started under it, on both sides
    for (let d = opt.out; ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, 'CLAUDE.md'))) die(`${d} has a CLAUDE.md, which every agent started under it would load: give an --out outside a project`);
      if (path.dirname(d) === d) break;
    }
  }
  fs.mkdirSync(opt.out, { recursive: true });
  const env = guards(opt.out);
  opt.fixtures = path.join(opt.out, 'fx');
  if (!fs.existsSync(path.join(opt.fixtures, 'nest-next'))) { const f = run('bash', [path.join(REPO, 'tests', 'fixtures.sh'), opt.fixtures], { env }); if (f.status !== 0) die(`tests/fixtures.sh failed: ${f.stderr}`); }
  if (opt.plant) {
    const { check, dir } = opt.plant;
    const p = run('bash', [path.join(REPO, 'tests', 'benchmark-plant.sh'), check, path.join(dir, 'project'), REPO, '41999', opt.fixtures], { env, stdio: 'inherit' });
    // a transcript put in <run-dir> can then be judged (--judge): the state before goes there too
    if (p.status === 0) fs.writeFileSync(path.join(dir, 'before.json'), JSON.stringify(snapshot(stateOf(path.join(dir, 'project.state'))), null, 2));
    process.exit(p.status ?? 1);
  }

  // The sides. A ref is extracted with git archive, so its own installer and templates run. Each side is recorded
  // with what identifies it (the commit, or a digest of what an install reads from the working tree) and the
  // permission mode: runs already in <out> are only kept for the same side, so a table never mixes two texts.
  const known = JSON.parse(read(path.join(opt.out, 'sides.json')) || '{}');
  if (opt.smoke && known.a) die(`${opt.out} holds a comparison: give --smoke its own --out`);
  const hasRuns = (name) => fs.existsSync(path.join(opt.out, name)) && fs.readdirSync(path.join(opt.out, name)).length > 0;
  const sides = {};
  const side = (name, ref) => {
    let src = REPO, id, label;
    if (ref) {
      id = git(REPO, 'rev-parse', '--verify', `${ref}^{commit}`) || die(`${ref} is not a commit of this repository`);
      src = path.join(opt.out, `src-${name}`); label = `${ref} at ${id.slice(0, 7)}`;
    } else {
      const reads = ['install.sh', 'lib', 'templates', 'dashboard'];
      const h = createHash('sha256').update(git(REPO, 'rev-parse', 'HEAD')).update(run('git', ['-C', REPO, 'diff', 'HEAD', '--', ...reads]).stdout || '');
      for (const f of git(REPO, 'ls-files', '--others', '--exclude-standard', '--', ...reads).split('\n').filter(Boolean)) h.update(f).update(read(path.join(REPO, f)));
      id = `tree:${h.digest('hex').slice(0, 16)}`;
      label = `working tree at ${git(REPO, 'rev-parse', '--short', 'HEAD')}${git(REPO, 'status', '--porcelain', '--', ...reads) ? ' with changes' : ''}`;
    }
    const was = known[name];
    if (was && hasRuns(name) && ((was.id && was.id !== id) || (was.mode && was.mode !== opt.mode))) die(`${opt.out} has runs of side ${name.toUpperCase()} for ${was.label}${was.mode ? `, mode ${was.mode}` : ''}: use another --out, or delete ${path.join(opt.out, name)}`);
    if (ref && (!fs.existsSync(path.join(src, 'install.sh')) || (was?.id && was.id !== id))) {
      fs.rmSync(src, { recursive: true, force: true }); fs.mkdirSync(src, { recursive: true });
      const x = run('sh', ['-c', 'git -C "$1" archive "$2" | tar -x -C "$3"', 'sh', REPO, id, src]); if (x.status !== 0) die(`could not extract ${ref}: ${x.stderr}`);
    }
    sides[name] = { src, label, id, mode: opt.mode, runs: opt.runs };
  };
  if (opt.a !== null && opt.only !== 'b') side('a', opt.a);
  if (opt.only !== 'a') side('b', opt.b);
  const all = { ...known, ...sides };
  fs.writeFileSync(path.join(opt.out, 'sides.json'), JSON.stringify(Object.fromEntries(['a', 'b'].filter((n) => all[n]).map((n) => [n, all[n]])), null, 2));
  opt.relay = path.join(opt.out, 'relay.json'); fs.writeFileSync(opt.relay, JSON.stringify(RELAY));

  const order = Object.keys(CHECKS), jobs = [];
  for (const name of Object.keys(sides)) for (const check of opt.checks) for (let n = 1; n <= opt.runs; n++) {
    jobs.push({ side: name, check, n, src: sides[name].src, dir: path.join(opt.out, name, `${check}-${n}`), port: 41000 + (name === 'b' ? 3000 : 0) + order.indexOf(check) * 100 + n });
  }
  // one check after another on each side would leave a side for last: interleave, so both see the same hour
  jobs.sort((x, y) => x.n - y.n || order.indexOf(x.check) - order.indexOf(y.check) || x.side.localeCompare(y.side));
  console.log(`benchmark: ${jobs.length} runs (${opt.checks.length} checks × ${opt.runs} × ${Object.keys(sides).length} side(s)), ${opt.jobs} at a time, in ${opt.out}`);
  let next = 0;
  await Promise.all(Array.from({ length: opt.jobs }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++]; const r = await one(job, opt, env);
      console.log(`  ${r.error ? 'ERR ' : r.pass ? 'ok  ' : 'FAIL'} ${job.side.toUpperCase()} ${job.check} #${job.n}${r.seconds ? ` ${r.seconds}s` : ''}${r.cost ? ` US$ ${r.cost.toFixed(2)}` : ''}${r.error ? ` — ${r.error}` : r.pass ? '' : ` — ${r.criteria.filter((c) => !c.ok).map((c) => c.name).join('; ')}`}`);
    }
  }));
  console.log('');
  process.exitCode = report(opt.out);
}

main();
