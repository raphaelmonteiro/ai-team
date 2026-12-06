// ai-team — PreToolUse guard for the team's subagents (called by hook.mjs).
// The agent files say what each role may not do; this turns the part that is a command
// or a file path into a refusal, so a compacted or confused agent cannot do it anyway.
// Only inside a subagent (`agent_type` in the hook input) and only for the team's roles:
// the user's session, the orchestrator and any other agent are untouched. AI_TEAM_GUARD=0 turns it off.
//
//   rule        who                              what is refused
//   readonly    reviewer, validator              any git subcommand that changes a repository or working tree, and
//                                                `wt.sh open|integrate|close` (wt.sh where, manifest and verify only read)
//   commit      builder, integrator, provisioner, spec-writer
//                                                `git add -A|--all|-u|.` and `--no-verify` (gate-and-commit: add by path, hooks on)
//   discard     builder, integrator, provisioner `git stash|restore|clean`, `reset --hard`, `checkout -- <path>`/`checkout .`, forced push
//                                                (`-f`, `--force`, `--force-with-lease`, a `+refspec`)
//   branch      builder, integrator, provisioner, spec-writer
//                                                a commit, merge, cherry-pick, revert, am or rebase while the repository is on a
//                                                protected branch, and a push whose destination is one (conf: GIT_PROTECTED_BRANCHES
//                                                for the root repository, BACKEND_/FRONTEND_PROTECTED_BRANCH for a package with
//                                                its own repository; worktrees count as their repository); with GIT_NO_PUSH=1, any push;
//                                                with a conf that is there and has no readable key, all of those (nothing is assumed
//                                                unprotected); a project with no conf at all (a copied profile) has nothing protected
//   env         every team role                  `compose down -v|--volumes`, `docker volume rm|prune`, `find /`
//   files       reviewer, validator              Write/Edit/MultiEdit/NotebookEdit outside the role's files:
//                                                reviewer: <changes>/<id>/review-report.md; validator: <changes>/<id>/validation-report.md,
//                                                <changes>/<id>/tasks.md and anything under .ai-team/local/evidence/<id>/.
//                                                <changes> is openspec/changes or .ai-team/openspec/changes of THIS project: the path is
//                                                resolved first (relative, `..`, symbolic links), so the same names in another folder,
//                                                in a worktree's copy, behind a link that leaves the project or under changes/archive/
//                                                are refused. Without CLAUDE_PROJECT_DIR (a call outside the hook) only the shape of the
//                                                normalized path is judged
//   state       every team role                  a Write/Edit/MultiEdit of openspec/changes/<id>/tasks.md that adds, changes or
//                                                removes the `<!-- state: … -->` line or the `<!-- fronts: … -->` line under it,
//                                                and `sed -i`/`perl -i` on them: those lines are written only by
//                                                .claude/ai-team/dashboard/state.sh
//
// One controlled exception, the reviewer's cloud review (reviewer.md, "Cloud review"): only with AI_TEAM_REVIEW_CLOUD=1 in the
// session's environment, the reviewer may create a branch `review/<id>`, write `review-report.md` at the project root, `git add`
// that file and commit while on a `review/…` branch, and push to `review/…`. Nothing else of the readonly rule is lifted.
//
// A command is read the way the shell splits it: into simple commands (on && || ; | & ( ) ` and newlines outside quotes) and
// each into words with the quotes removed. So `cd x && git add -A` is refused and `git log | head` is not, `git -C "/a b" add -A`
// is seen for what it is, and `echo "git add -A"` is one word of echo. `cd <dir>` and `git -C <dir>` set the folder whose branch
// the branch rule reads (git is asked only for those subcommands), per subshell, with `pushd`/`popd`; a `cd` to a folder the
// guard cannot know (`cd "$DIR"`) leaves the folder where it was. The text given to `bash -c` and `eval`, and a "$(…)" inside
// double quotes, are read as commands too. It is a safety net, not a security boundary: an agent that hides the command in a
// script, a variable or an alias gets past it, as it would past the prose.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readConf } from './conf.mjs';

const ENV_RULES = [
  [/\b(?:docker[ -]compose|podman[ -]compose)\b.*\bdown\b.*(?:\s-v\b|\s--volumes\b)/, 'compose down -v removes the volumes of the main stack'],
  [/\bdocker\s+volume\s+(?:rm|prune)\b/, 'removing docker volumes'],
  [/(?:^|\s)find\s+\/(?:\s|$)/, '`find /`: search only in project folders'],
];
const MUTATING_GIT = new Set(['add', 'am', 'apply', 'branch', 'checkout', 'cherry-pick', 'clean', 'commit', 'merge', 'mv', 'pull', 'push',
  'rebase', 'reset', 'restore', 'revert', 'rm', 'stash', 'switch', 'tag', 'worktree']);
const READ_GIT_BRANCH = /^(?:\s+(?:-a|-r|--all|--list|-v|-vv|--show-current|--contains\s+\S+|--merged|--no-merged)?)*\s*$/;

export const ROLES = {
  builder: { rules: ['env', 'commit', 'discard', 'branch', 'state'] },
  integrator: { rules: ['env', 'commit', 'discard', 'branch', 'state'] },
  provisioner: { rules: ['env', 'commit', 'discard', 'branch', 'state'] },
  'spec-writer': { rules: ['env', 'commit', 'branch', 'state'] },
  reviewer: { rules: ['env', 'readonly', 'state'], files: ['review-report.md'] },
  validator: { rules: ['env', 'readonly', 'state'], files: ['validation-report.md', 'tasks.md'], evidence: true },
};
const CHANGE_HOMES = ['openspec/changes', '.ai-team/openspec/changes'];   // where a project keeps its changes
const EVIDENCE_HOME = '.ai-team/local/evidence';
const REVIEW_BRANCH = /^review\/[a-z0-9][a-z0-9._-]*$/;
const WT_WRITES = new Set(['open', 'integrate', 'close']);
const SHELL_PREFIX = new Set(['{', '!', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', 'time', 'builtin', 'command']);
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const TASKS_FILE = /(?:^|\/)openspec\/changes\/[^/]+\/tasks\.md$/;
const STATE_LINE = /<!--\s*(?:state|fronts)\s*:[\s\S]*?-->/gi;   // the state line and the open fronts under it
const STATE_WHY = 'the `<!-- state: … -->` line of tasks.md (and the `<!-- fronts: … -->` line under it) is written only by the state script: run `.claude/ai-team/dashboard/state.sh <change-id> <stage> <who> [note]` and leave those lines out of the edit';

const str = (v) => (typeof v === 'string' ? v : '');

// a command line → its simple commands, [{ text, words, sub }]: split outside quotes on && || ; | & ( ) ` and newlines.
// `words` are the shell words with quotes and backslashes removed and without the redirections (`2>&1`, `> file`);
// `text` is the piece as written (the env rules read it); `sub` names the subshell the piece runs in ('' at the top,
// '1', '1.2', …), so a `cd` inside `( … )` or `$( … )` does not leak out of it. What the shell does not run is not
// read as a command: a `#` comment, and the body of a here-document, unless it feeds a shell (`bash <<EOF`). A
// command substitution inside double quotes is read as the command it is.
const REDIR_ONLY = /^(?:\d*(?:>>?|<|>\||<>|>&|<&)|&>>?|<<<)$/;
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'eval', 'source', '.', 'xargs', 'ssh', 'sudo', 'env']);
export function lex(cmd) {
  const out = [], sub = [], docs = []; let words = [], w = '', has = false, q = '', start = -1, redir = false, skip = false, subs = 0, tick = false;
  const endWord = () => {
    if (has) {
      if (redir) skip = REDIR_ONLY.test(w);        // `> file`: the target is the next word
      else if (skip) skip = false;
      else words.push(w);
    }
    w = ''; has = false; redir = false;
  };
  const endPiece = (i) => { endWord(); skip = false; if (words.length) out.push({ text: cmd.slice(start, i).trim(), words, sub: sub.join('.') }); words = []; start = -1; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i], n = cmd[i + 1] || '';
    if (q === "'") { if (c === "'") q = ''; else w += c; continue; }
    if (q === '"') {
      if (c === '"') q = '';
      else if (c === '\\' && /["\\$`\n]/.test(n)) { if (n !== '\n') w += n; i++; }
      else if ((c === '$' && n === '(') || c === '`') {   // "$(cmd)" and "`cmd`" run cmd
        let j = c === '`' ? i + 1 : i + 2, depth = 1; const from = j;
        if (c === '`') while (j < cmd.length && cmd[j] !== '`') j += cmd[j] === '\\' ? 2 : 1;
        else for (; j < cmd.length; j++) { if (cmd[j] === '(') depth++; else if (cmd[j] === ')' && --depth === 0) break; }
        const id = `${sub.concat(++subs).join('.')}`;
        for (const piece of lex(cmd.slice(from, j))) out.push({ ...piece, sub: piece.sub ? `${id}.${piece.sub}` : id });
        w += '$'; i = j;
      }
      else w += c;
      continue;
    }
    if (c === '\\' && n === '\n') { i++; continue; }   // a line continuation
    if (c === '#' && !has) { const e = cmd.indexOf('\n', i); i = (e < 0 ? cmd.length : e) - 1; continue; }   // a comment, to the end of its line
    if (c === '<' && n === '<' && cmd[i + 2] !== '<' && /^\d*$/.test(w)) {   // a here-document: <<[-]WORD
      let j = i + 2, d = '', dq = ''; const strip = cmd[j] === '-'; if (strip) j++;
      while (cmd[j] === ' ' || cmd[j] === '\t') j++;
      for (; j < cmd.length; j++) {
        const x = cmd[j];
        if (dq) { if (x === dq) dq = ''; else d += x; continue; }
        if (x === "'" || x === '"') { dq = x; continue; }
        if (x === '\\' && cmd[j + 1]) { d += cmd[++j]; continue; }
        if (/[\s;&|()<>]/.test(x)) break;
        d += x;
      }
      if (start < 0) start = i;
      w = ''; has = false; redir = false;
      // its body is data, unless the command is a shell (or unknown yet): then it is read as commands
      if (d && words.length && !SHELLS.has(words[0].split('/').pop())) docs.push({ d, strip });
      i = j - 1; continue;
    }
    if (c === '\n') {
      endPiece(i);
      while (docs.length) {   // skip each pending here-document, up to the line that is its word
        const { d, strip } = docs.shift(); let k = i + 1;
        for (;;) {
          const e = cmd.indexOf('\n', k), line = cmd.slice(k, e < 0 ? cmd.length : e);
          if (e < 0 || (strip ? line.replace(/^\t+/, '') : line) === d) { i = e < 0 ? cmd.length : e; break; }
          k = e + 1;
        }
      }
      continue;
    }
    if (c === ';') { endPiece(i); continue; }
    if (c === '(') { endPiece(i); sub.push(++subs); continue; }
    if (c === ')') { endPiece(i); sub.pop(); continue; }
    if (c === '`') { endPiece(i); if (tick) sub.pop(); else sub.push(++subs); tick = !tick; continue; }
    if (c === '|') { endPiece(i); if (n === '|' || n === '&') i++; continue; }
    if (c === '&') {
      if (n === '&') { endPiece(i); i++; continue; }
      if (n === '>' || cmd[i - 1] === '>' || cmd[i - 1] === '<') { if (start < 0) start = i; w += c; has = true; continue; }   // &>file, 2>&1
      endPiece(i); continue;
    }
    if (c === ' ' || c === '\t') { endWord(); continue; }
    if (start < 0) start = i;
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (c === '\\' && n) { w += n; i++; has = true; continue; }
    if ((c === '>' || c === '<') && /^(?:\d*|&)$/.test(w)) redir = true;   // a redirection, not an argument
    w += c; has = true;
  }
  endPiece(cmd.length);
  return out;
}

// the words of a simple command → { sub, args, dirs } of its git call (`git [-C dir] [-c k=v] [--opt] <sub> <args>`), or null.
// `dirs`: every -C, in order (each one is relative to the one before, as git reads them)
function gitCall(words) {
  const i = words.findIndex((w) => w === 'git' || w.endsWith('/git'));
  if (i < 0) return null;
  const dirs = []; let j = i + 1;
  for (; j < words.length; j++) {
    const w = words[j];
    if (w === '-C') { dirs.push(words[++j] || ''); continue; }
    if (w === '-c' || w === '--git-dir' || w === '--work-tree' || w === '--namespace' || w === '--exec-path') { j++; continue; }
    if (!w.startsWith('-')) break;
  }
  const sub = words[j];
  return sub && /^[a-z][a-z-]*$/.test(sub) ? { sub, args: words.slice(j + 1), dirs } : null;
}
const joined = (args) => args.map((a) => ` ${a}`).join('');
const shortFlag = (args, letter) => args.some((a) => /^-[A-Za-z]+$/.test(a) && a.includes(letter));

// subcommands that write commits on the current branch (or rewrite it)
const COMMITTING = new Set(['commit', 'merge', 'cherry-pick', 'revert', 'am', 'rebase']);
const splitList = (v) => str(v).split(/[\s,]+/).filter(Boolean);
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
// the real path of a file that may not exist yet: the symbolic links of the part that exists are followed and the rest is
// kept as written; null when a link on the way leads nowhere (writing through it would create its target)
function realTarget(p) {
  // walked the way the OS walks it: each link is followed where it stands, so `link/..` is the parent of the link's
  // target, not of the link (path.resolve would drop the `..` before any link is seen)
  let cur = path.parse(p).root || path.sep;
  for (const seg of p.slice(cur.length).split(path.sep === '\\' ? /[\\/]+/ : /\/+/)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { cur = path.dirname(cur); continue; }
    const next = path.join(cur, seg); let link = false;
    try { link = fs.lstatSync(next).isSymbolicLink(); } catch { cur = next; continue; }   // not there (yet): taken as written
    if (!link) { cur = next; continue; }
    try { cur = fs.realpathSync(next); } catch { return null; }
  }
  return cur;
}
// .claude/ai-team.conf of the project: its keys, and whether the file is there with none readable (damaged, or no permission).
// A project without the file (a copied profile) is not broken: it has nothing declared.
function loadConf(root) {
  try { fs.accessSync(path.join(root, '.claude', 'ai-team.conf'), fs.constants.F_OK); } catch { return { conf: {}, broken: false }; }
  const conf = readConf(root);
  return { conf, broken: Object.keys(conf).length === 0 };
}

// the protected branches of the repository that holds `dir` (a worktree counts as its repository)
function protectedFor(dir, ctx) {
  // a folder git cannot answer for (it is not there, or is no repository) is judged as the session's own folder
  const ask = ['rev-parse', '--path-format=absolute', '--git-common-dir'];
  const common = ctx.git(dir, ask) || (dir !== ctx.cwd ? ctx.git(ctx.cwd, ask) : null);
  if (!common) return [];
  const repo = real(path.basename(common) === '.git' ? path.dirname(common) : common), c = ctx.conf, root = ctx.root;
  const own = (p) => c[`${p}_OWN_REPO`] === '1' && c[`${p}_DIR`] && real(path.resolve(root, c[`${p}_DIR`])) === repo;
  for (const p of ['BACKEND', 'FRONTEND']) if (own(p)) return splitList(c[`${p}_PROTECTED_BRANCH`]);
  return [...new Set([...splitList(c.GIT_PROTECTED_BRANCHES),
    ...['BACKEND', 'FRONTEND'].filter((p) => c[`${p}_OWN_REPO`] !== '1').flatMap((p) => splitList(c[`${p}_PROTECTED_BRANCH`]))])];
}
const currentBranch = (dir, ctx) => {
  const ask = ['symbolic-ref', '--quiet', '--short', 'HEAD'];
  return ctx.git(dir, ask) || (dir !== ctx.cwd && !ctx.git(dir, ['rev-parse', '--git-dir']) ? ctx.git(ctx.cwd, ask) : null);
};

// the branches a `git push <rest>` writes to: its refspecs' destinations, else the current branch; '*' for --all/--mirror
function pushTargets(words, dir, ctx) {
  if (words.some((w) => w === '--all' || w === '--mirror' || w === '--branches')) return ['*'];
  const pos = words.filter((w) => !w.startsWith('-'));
  const refs = pos.slice(1);
  if (!refs.length) return words.includes('--tags') ? [] : [currentBranch(dir, ctx)].filter(Boolean);
  return refs.map((r) => {
    let d = r.replace(/^\+/, ''); d = d.includes(':') ? d.slice(d.indexOf(':') + 1) : d;
    if (d === 'HEAD') d = currentBranch(dir, ctx) || '';
    return d.replace(/^refs\/heads\//, '');
  }).filter(Boolean);
}

function checkBranch(sub, args, dir, ctx) {
  if (!COMMITTING.has(sub) && sub !== 'push') return null;
  if (ctx.confBroken) return `\`.claude/ai-team.conf\` is there but none of its keys can be read, so the protected branches are unknown: \`git ${sub}\` is refused until the conf is fixed (restore the file or run the installer with --render)`;
  if (sub === 'push' && ctx.conf.GIT_NO_PUSH === '1') return '`git push` is prohibited here (GIT_NO_PUSH=1): the developer pushes; leave the commits on the branch';
  const prot = protectedFor(dir, ctx);
  if (!prot.length) return null;
  if (sub === 'push') {
    const hit = pushTargets(args, dir, ctx).find((b) => b === '*' || prot.includes(b));
    return hit ? `push to the protected branch \`${hit === '*' ? prot.join('`, `') : hit}\` is prohibited: push only the change's own branch` : null;
  }
  const b = currentBranch(dir, ctx);
  return b && prot.includes(b) ? `\`git ${sub}\` on the protected branch \`${b}\` is prohibited: work on the change's branch (change/<id>, see the worktree skill)` : null;
}

// a mutating git subcommand that only reads in this form (`git branch -a`, `git stash list`, `git worktree list`)
const readsOnly = (sub, args) => (sub === 'branch' && READ_GIT_BRANCH.test(joined(args))) || (sub === 'stash' && (args[0] === 'list' || args[0] === 'show')) || (sub === 'worktree' && args[0] === 'list');
const forced = (args) => args.some((a) => a === '--force' || a === '--force-if-includes' || /^--force-with-lease(?:=.*)?$/.test(a)) || shortFlag(args, 'f')
  || args.filter((a) => !a.startsWith('-')).slice(1).some((a) => a.startsWith('+'));

// the steps of the reviewer's cloud review (AI_TEAM_REVIEW_CLOUD=1): the branch review/<id>, its one file, its push
function cloudReviewStep(sub, args, dir, ctx) {
  const onReview = () => REVIEW_BRANCH.test(currentBranch(dir, ctx) || '');
  const report = (a) => a === 'review-report.md' || a === './review-report.md';
  if (sub === 'checkout' || sub === 'switch') {   // creating the branch, never moving one or discarding files
    const i = args.findIndex((a) => a === '-b' || a === '-c');
    return i >= 0 && REVIEW_BRANCH.test(args[i + 1] || '') && args.every((a, k) => k === i || k === i + 1 || (!a.startsWith('-') && a !== '.'));
  }
  if (sub === 'add') return args.length === 1 && report(args[0]) && onReview();
  if (sub === 'commit') {
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === '-m' || a === '--message') { k++; continue; }
      if (a === '-q' || a === '--quiet' || a === '--' || /^--message=/.test(a) || report(a)) continue;
      return false;
    }
    return onReview();
  }
  if (sub === 'push') {
    if (forced(args)) return false;
    // only the branch itself goes up: nothing deleted, no tags, no other branch pushed under its name
    if (args.some((a) => ['--delete', '-d', '--tags', '--follow-tags', '--prune', '--all', '--mirror', '--branches'].includes(a))) return false;
    if (args.filter((a) => !a.startsWith('-')).slice(1).some((r) => r.includes(':') && !/^(?:HEAD|(?:refs\/heads\/)?review\/[a-z0-9][a-z0-9._-]*):/.test(r))) return false;
    const to = pushTargets(args, dir, ctx);
    return to.length > 0 && to.every((b) => REVIEW_BRANCH.test(b));
  }
  return false;
}

// `-n` of `git commit`, alone or in a cluster (`-nm msg`, `-anm msg`); a letter after m, F, C or c in a cluster is
// that option's value, and so is the word after one that ends the cluster
function commitNoVerify(args) {
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === '--') break;
    if (['--message', '--file', '--author', '--date', '--reuse-message', '--reedit-message', '--fixup', '--squash', '--template', '--cleanup'].includes(a)) { k++; continue; }
    const m = /^-([A-Za-z]+)$/.exec(a);
    if (!m) continue;
    if (m[1].split(/[mFCct]/)[0].includes('n')) return true;
    if (/[mFCct]$/.test(m[1])) k++;
  }
  return false;
}

function checkCommand(role, cmd, ctx, depth = 0) {
  // the folder each subshell is in: a piece starts where its parent subshell stood when it opened
  const dirs = { '': ctx.cwd }, stacks = {};
  for (const { text, words, sub: at } of lex(cmd)) {
    if (dirs[at] === undefined) { let p = at; do { p = p.includes('.') ? p.slice(0, p.lastIndexOf('.')) : ''; } while (dirs[p] === undefined); dirs[at] = dirs[p]; }
    const dir = dirs[at];
    let k0 = 0; while (SHELL_PREFIX.has(words[k0])) k0++;   // `then cd x`, `{ cd x`
    if (words[k0] === 'cd' || words[k0] === 'pushd') {
      const to = words.slice(k0 + 1).find((w) => !w.startsWith('-'));
      if (words[k0] === 'pushd') (stacks[at] ||= []).push(dir);
      // a target the guard cannot know (`cd $(…)`, `cd "$DIR"`) leaves the folder as it was
      if (to && !/[$`]/.test(to)) dirs[at] = path.resolve(dir, to.replace(/^~(?=\/|$)/, ctx.home));
      continue;
    }
    if (words[k0] === 'popd') { if (stacks[at] && stacks[at].length) dirs[at] = stacks[at].pop(); continue; }
    // a command given to a shell as text is a command: `bash -c "…"`, `eval "…"`
    const sh = (words[k0] || '').split('/').pop();
    if (depth < 3 && (sh === 'eval' || (['bash', 'sh', 'zsh', 'dash', 'ksh'].includes(sh) && words.includes('-c')))) {
      const inner = sh === 'eval' ? words.slice(k0 + 1).join(' ') : words[words.indexOf('-c') + 1] || '';
      const why = checkCommand(role, inner, { ...ctx, cwd: dir }, depth + 1);
      if (why) return why;
    }
    if (role.rules.includes('state') && /(?:^|\s)(?:sed|perl)\b[^\n]*?\s(?:-[a-zA-Z]*i|--in-place)/.test(text) && /\b(?:state|fronts)\b/i.test(text) && /tasks\.md\b/.test(text)) return STATE_WHY;
    if (role.rules.includes('env')) for (const [re, why] of ENV_RULES) if (re.test(text)) return why;
    if (role.rules.includes('readonly')) {
      const k = words.findIndex((w) => w === 'wt.sh' || w.endsWith('/wt.sh'));
      if (k >= 0 && WT_WRITES.has(words[k + 1])) return `\`wt.sh ${words[k + 1]}\` changes a repository or working tree; this role only reads (wt.sh where, manifest, verify)`;
    }
    const g = gitCall(words);
    if (!g) continue;
    const { sub, args } = g;
    const gdir = g.dirs.reduce((d, c) => path.resolve(d, c), dir);
    if (role.rules.includes('readonly') && MUTATING_GIT.has(sub) && !readsOnly(sub, args) && !(ctx.cloud && cloudReviewStep(sub, args, gdir, ctx)))
      return `\`git ${sub}\` changes a repository or working tree; this role only reads (git show, log, diff, status, cat-file)`;
    if (role.rules.includes('commit')) {
      if (sub === 'add' && (args.some((a) => ['-A', '--all', '-u', '--update', '.', './', ':/', '*'].includes(a)) || shortFlag(args, 'A') || shortFlag(args, 'u'))) return '`git add` only by path (`git add <file>`), never -A, --all, -u or .';
      if (args.includes('--no-verify') || (sub === 'commit' && commitNoVerify(args))) return '`--no-verify` skips the hooks; run the gate and let them run';
    }
    if (role.rules.includes('discard')) {
      if (sub === 'stash' || sub === 'restore' || sub === 'clean') return `\`git ${sub}\` discards work; prohibited for this role`;
      if (sub === 'reset' && args.includes('--hard')) return '`git reset --hard` discards work; prohibited for this role';
      if (sub === 'checkout' && args.some((a) => a === '--' || a === '.')) return '`git checkout -- <path>` discards work; prohibited for this role';
      if (sub === 'push' && forced(args)) return 'forced push is prohibited for this role: nothing in the cycle needs one (a branch that fell behind gets a merge of the working branch, not a rebase)';
    }
    if (role.rules.includes('branch')) {
      const why = checkBranch(sub, args, gdir, ctx);
      if (why) return why;
    }
  }
  return null;
}

// a file tool of a role with its own files → reason, or null when the path is one of them (the table at the top)
function checkFile(role, tool, input, { root, cwd, cloud }) {
  // a backslash separates folders only where the system says so; elsewhere it is a character of the name
  const given = str(input && (input.file_path || input.notebook_path)), raw = path.sep === '\\' ? given.replace(/\\/g, '/') : given;
  if (!raw) return null;
  const mine = `openspec/changes/<id>/${role.files.join('|')}${role.evidence ? ` and ${EVIDENCE_HOME}/<id>/` : ''}`;
  const deny = (more = '') => `${tool} outside ${mine}: this role writes only ${role.files.length > 1 || role.evidence ? 'those files' : 'its report'}${more}`;
  if (!root) {   // no project root to resolve against: the shape of the normalized path
    const f = path.posix.normalize(raw);
    if (role.files.some((n) => new RegExp(`(?:^|/)openspec/changes/(?!archive/)[^/]+/${n.replace('.', '\\.')}$`).test(f))) return null;
    if (role.evidence && new RegExp(`(?:^|/)${EVIDENCE_HOME.replace(/\./g, '\\.')}/[^/]+/[^/]`).test(f) && !f.split('/').includes('..')) return null;
    return cloud && f === 'review-report.md' ? null : deny();
  }
  const base = real(root), abs = realTarget(path.isAbsolute(raw) ? raw : `${real(cwd || root)}${path.sep}${raw}`);
  if (!abs) return deny(' (the path goes through a symbolic link that leads nowhere)');
  const rel = path.relative(base, abs).split(path.sep).join('/');
  if (!rel || rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return deny(' of this project (the path resolves outside it)');
  for (const home of CHANGE_HOMES) {
    if (!rel.startsWith(`${home}/`)) continue;
    const [id, name, ...deeper] = rel.slice(home.length + 1).split('/');
    if (id && id !== 'archive' && name && !deeper.length && role.files.includes(name)) return null;
  }
  if (role.evidence && rel.startsWith(`${EVIDENCE_HOME}/`) && rel.slice(EVIDENCE_HOME.length + 1).split('/').filter(Boolean).length >= 2) return null;
  if (cloud && rel === 'review-report.md') return null;
  const copy = /^\.claude\/worktrees\/[^/]+\/(?:.*\/)?((?:\.ai-team\/)?openspec\/changes\/[^/]+\/([^/]+))$/.exec(rel);
  return copy && role.files.includes(copy[2]) ? deny(`; that is the worktree's copy: write ${copy[1]} in the main checkout`) : deny();
}

// the state lines of a text, normalized (spacing), in order
const stateLines = (text) => (str(text).match(STATE_LINE) || []).map((l) => l.replace(/\s+/g, ' ').trim());
const sameLines = (a, b) => a.length === b.length && a.every((l, i) => l === b[i]);
// the state lines of a whole tasks.md: the header's (before the first `## ` section), state first; null without one
const headerState = (text) => { const l = stateLines(str(text).split(/^## /m)[0]); const st = l.find((x) => /^<!--\s*state/i.test(x)); return st ? [st, ...l.filter((x) => /^<!--\s*fronts/i.test(x)).slice(0, 1)].join('\n') : null; };

// a file tool on a change's tasks.md that touches the state line → reason, else null. Edit/MultiEdit: the state
// lines of old_string and new_string must be the same (an edit around the line that keeps it goes on). Write: the
// header's line must stay what is on disk (read relative to the hook's cwd); a new file must come without one.
function checkState(tool, input, cwd, readFile) {
  const file = path.posix.normalize(str(input && input.file_path).replace(/\\/g, '/'));   // a/../a/tasks.md is tasks.md
  if (!TASKS_FILE.test(file)) return null;
  if (tool === 'Edit') return sameLines(stateLines(input.old_string), stateLines(input.new_string)) ? null : STATE_WHY;
  if (tool === 'MultiEdit') {
    const edits = Array.isArray(input.edits) ? input.edits : [];
    return edits.every((e) => e && sameLines(stateLines(e.old_string), stateLines(e.new_string))) ? null : STATE_WHY;
  }
  if (tool === 'Write') {
    let before = null;
    try { before = readFile(path.resolve(cwd || process.cwd(), file)); } catch { before = null; }
    return headerState(input.content) === (before === null ? null : headerState(before)) ? null : STATE_WHY;
  }
  return null;
}

// hook input (PreToolUse) → refusal reason, or null when the call may go on
const runGit = (dir, args) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
  return r.status === 0 ? r.stdout.trim() || null : null;
};

export function guard(h, env = process.env, { readFile = (f) => fs.readFileSync(f, 'utf8'), git = runGit, conf = null } = {}) {
  if (env.AI_TEAM_GUARD === '0') return null;
  if (!h || typeof h !== 'object' || h.hook_event_name !== 'PreToolUse') return null;
  const role = ROLES[str(h.agent_type)];
  if (!role) return null;
  const tool = str(h.tool_name), input = h.tool_input && typeof h.tool_input === 'object' ? h.tool_input : {};
  const cloud = h.agent_type === 'reviewer' && env.AI_TEAM_REVIEW_CLOUD === '1';
  let why = null;
  if (tool === 'Bash') {
    const root = env.CLAUDE_PROJECT_DIR || str(h.cwd) || process.cwd();
    let cfg = conf, broken = false;   // read only when a branch rule needs it
    const load = () => { if (!cfg) ({ conf: cfg, broken } = loadConf(root)); return cfg; };
    const ctx = { cwd: str(h.cwd) || root, root, home: env.HOME || '', git, cloud, get conf() { return load(); }, get confBroken() { load(); return broken; } };
    why = checkCommand(role, str(input.command), ctx);
  }
  else if (FILE_TOOLS.has(tool)) {
    if (role.files) why = checkFile(role, tool, input, { root: str(env.CLAUDE_PROJECT_DIR), cwd: str(h.cwd), cloud });
    if (!why && role.rules.includes('state')) why = checkState(tool, input, str(h.cwd), readFile);
  }
  return why ? `ai-team guard (${h.agent_type}): ${why}. See .claude/agents/${h.agent_type}.md.` : null;
}

export const denyOutput = (reason) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
