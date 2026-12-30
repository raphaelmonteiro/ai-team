#!/usr/bin/env bash
# ai-team — one worktree per change (or ad-hoc task).
#
#   wt.sh open <id> <front>        creates or reuses the change/<id> branch and the worktree;
#                                  prints the front's folder inside the worktree
#   wt.sh where <id>               the change's worktrees, one per line: <folder> <branch>
#   wt.sh manifest <id> [front]    what integrating would bring in, per repository: work branch, base, head and
#                                  every commit of <work branch>..change/<id>; changes nothing
#   wt.sh verify <id> <front> [--approved <sha>]
#                                  says whether the change may be integrated (rules below); changes nothing;
#                                  exit 1 with one line per reason
#   wt.sh integrate <id> <front> [--approved <sha>]
#                                  verify, then merge --no-ff of change/<id> into the work branch,
#                                  in the main checkout; prints the merge sha and, on stderr, whether the merged code is
#                                  the same as the checked head's (the gate recorded there still holds) or not
#   wt.sh close <id> <front>       removes that front's worktree and deletes its change branch, when it is
#                                  integrated or has no commits; another front's worktree is never touched
#   wt.sh close <id>               the same for every front that has commits and is integrated; a front that
#                                  is not integrated, or has no commits yet (someone may be starting), stays
#
# <front>: backend (sections 0 and 1) or frontend (section 2). Reads .claude/ai-team.conf.
# Worktrees live in .claude/worktrees/: <id>/ for the root repository and
# <id>-<folder>/ for a package with its own git.
#
# What may be integrated. A change (a folder <openspec>/changes/<id>/ in the main checkout) is integrated only when,
# for the front's repository:
#   - every commit of <work branch>..change/<id> is recorded in tasks.md (`<!-- commits: … -->` or
#     `<!-- applied: … -->`) and cited in a `Commits reviewed:` line of review-report.md (any round);
#   - the last `Result:` of review-report.md is APPROVED;
#   - a `<!-- gate: <sha> name=code … -->` line of tasks.md cites the branch head, with every code 0;
#   - a `<!-- tests: <sha> unit=… integration=… contract=… e2e=… -->` line cites the head, each level
#     passed, skipped (with its reason after " · ") or n/a, none failed;
#   - when section "3. Validation" has tasks, validation-report.md says `Result: APPROVED` and its
#     `Validated at:` line cites the branch head;
#   - the worktree has no uncommitted change to a tracked file.
# A sha counts by prefix (7 characters or more). A commit, an amend or a rebase after the approval is not cited
# anywhere, so it is refused until a later round reads it. An ad-hoc task has no folder: it is integrated with
# --approved <sha>, the head the reviewer approved. There is no way around the check here: the developer who wants
# to integrate something else merges it by hand.
set -euo pipefail

PROJ="$(cd "$(dirname "$0")/../../.." && pwd -P)"
CONF="$PROJ/.claude/ai-team.conf"
WT="$PROJ/.claude/worktrees"
die() { echo "wt: $*" >&2; exit 1; }
[[ -f "$CONF" ]] || die "$CONF not found"
# shellcheck disable=SC1090
. "$CONF"

USAGE="usage: wt.sh open|where|manifest|verify|integrate|close <id> [backend|frontend] [--approved <sha>] (id in kebab-case)"
CMD="${1:-}"; ID="${2:-}"; FRONT="${3:-}"; APPROVED=""
[[ "$ID" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || die "$USAGE"
if [[ "${4:-}" == --approved ]]; then
  APPROVED="${5:-}"
  [[ "$APPROVED" =~ ^[0-9a-f]{7,40}$ ]] || die "--approved takes a commit sha (7 to 40 hex characters)"
elif [[ -n "${4:-}" ]]; then die "$USAGE"; fi
BR="change/$ID"

root_is_repo() { [[ "$(git -C "$PROJ" rev-parse --show-toplevel 2>/dev/null)" == "$PROJ" ]]; }

front() { # sets REPO (main checkout), WORK (work branch), ROOT (worktree) and CODE (front's folder)
  local P has dir own br
  case "$1" in
    backend|infra) P=BACKEND ;;
    frontend)      P=FRONTEND ;;
    *) die "invalid front: '$1' (backend or frontend)" ;;
  esac
  has="HAS_$P"; dir="${P}_DIR"; own="${P}_OWN_REPO"; br="${P}_BRANCH"
  if [[ "${!has:-0}" != 1 ]]; then
    # no backend package: section 0 (the provisioner's) still has a home, the root repository
    [[ "$P" == BACKEND ]] && root_is_repo || die "the project has no $1"
    REPO="$PROJ"; ROOT="$WT/$ID"; CODE="$ROOT"
    WORK="${GIT_WORK_BRANCH:-}"
    [[ -n "$WORK" ]] || WORK="$(git -C "$REPO" branch --show-current)"
    [[ -n "$WORK" ]] || die "unknown work branch for $1 (fill in GIT_WORK_BRANCH in the conf)"
    return 0
  fi
  local d="${!dir:-.}"
  if [[ "${!own:-0}" == 1 ]]; then
    REPO="$PROJ/$d"; ROOT="$WT/$ID-$(basename "$d")"; CODE="$ROOT"
  else
    root_is_repo || die "$PROJ is not the root of a git repository"
    REPO="$PROJ"; ROOT="$WT/$ID"
    if [[ "$d" == . ]]; then CODE="$ROOT"; else CODE="$ROOT/$d"; fi
  fi
  WORK="${!br:-}"
  [[ -n "$WORK" ]] || WORK="$(git -C "$REPO" branch --show-current)"
  [[ -n "$WORK" ]] || die "unknown work branch for $1 (fill in ${P}_BRANCH in the conf)"
}

repos() { # repositories where a change can have a worktree
  root_is_repo && echo "$PROJ"
  local P own dir
  for P in BACKEND FRONTEND; do
    own="${P}_OWN_REPO"; dir="${P}_DIR"
    [[ "${!own:-0}" == 1 ]] && echo "$PROJ/${!dir}"
  done
  return 0
}

worktree_of() { # repo → folder of the worktree holding the change branch (empty if none)
  git -C "$1" worktree list --porcelain | awk -v b="branch refs/heads/$BR" '/^worktree /{p=substr($0,10)} $0==b{print p}'
}

has_commits() { # repo → 0 if the (integrated) change branch has commits of its own: `integrate` merges with --no-ff, so
  # the tip of a merged branch is off the work branch's first-parent line; a branch with no commits sits on it
  local tip; tip="$(git -C "$1" rev-parse "refs/heads/$BR")"
  ! git -C "$1" rev-list --first-parent HEAD | awk -v t="$tip" '$0 == t { f = 1 } END { exit !f }'
}

ignore_worktrees() { # keeps .claude/worktrees/ out of the root git, without touching .gitignore
  root_is_repo || return 0
  local ex; ex="$(git -C "$PROJ" rev-parse --git-path info/exclude)"
  [[ "$ex" = /* ]] || ex="$PROJ/$ex"
  grep -qxF '.claude/worktrees/' "$ex" 2>/dev/null || { mkdir -p "$(dirname "$ex")"; echo '.claude/worktrees/' >> "$ex"; }
}

# --- what may be integrated ------------------------------------------------------------------------------------
changes_dir() { # the changes folder in the main checkout: OPENSPEC_HOME in the conf, else the first that exists
  case "${OPENSPEC_HOME:-}" in
    .ai-team) echo "$PROJ/.ai-team/openspec/changes" ;;
    .)        echo "$PROJ/openspec/changes" ;;
    *) if [[ -d "$PROJ/.ai-team/openspec" ]]; then echo "$PROJ/.ai-team/openspec/changes"
       elif [[ -d "$PROJ/openspec" ]]; then echo "$PROJ/openspec/changes"
       else echo "$PROJ/.ai-team/openspec/changes"; fi ;;
  esac
}
hex_words() { # stdin → every word made only of 0-9a-f, 7 to 40 long, one per line
  awk '{ n = split($0, w, /[^0-9A-Za-z]+/)
         for (i = 1; i <= n; i++) if (length(w[i]) >= 7 && length(w[i]) <= 40 && w[i] ~ /^[0-9a-f]+$/) print w[i] }'
}
cited() { # full-sha, list of words → 0 if one of the words is a prefix of the sha
  local w
  for w in $2; do [[ "$1" == "$w"* ]] && return 0; done
  return 1
}
commits_of() { git -C "$REPO" rev-list --reverse "refs/heads/$WORK..refs/heads/$BR"; }   # what the merge brings in
gate_after() { # merge sha → on stderr, whether the merge has exactly the code of the branch it brought in
  local t h; t="$(git -C "$REPO" rev-parse "$1^{tree}")"
  h="$(git -C "$REPO" rev-parse --verify -q "$1^2^{tree}" || true)"   # empty when it is not a merge commit
  if [[ -n "$h" && "$t" == "$h" ]]; then
    echo "wt: same code as $(git -C "$REPO" rev-parse --short "$1^2"): a gate recorded there holds for the merge" >&2
  else
    echo "wt: the merged code is not the one the gate ran on: run the gate in the main checkout" >&2
  fi
}
manifest() { # the front set by front(): one block, on stdout
  local c
  echo "repo ${REPO#"$PROJ"/}"
  echo "work $WORK"
  echo "base $(git -C "$REPO" merge-base "refs/heads/$WORK" "refs/heads/$BR")"
  echo "head $(git -C "$REPO" rev-parse "refs/heads/$BR")"
  for c in $(commits_of); do echo "commit $c $(git -C "$REPO" log -1 --format=%s "$c")"; done
}
# the front set by front() → 0 when it may be integrated; else 1, with one "  - reason" line per problem in WHY
verify() {
  local ch head commits c w recorded reviewed last gate g gsha pair pairs ok=0 val vat sec3 tok=0 reason tier st
  WHY="" VERIFIED_HEAD=""
  why() { WHY="$WHY  - $*"$'\n'; }
  # a git failure here is a refusal, never "nothing to check"
  head="$(git -C "$REPO" rev-parse --verify -q "refs/heads/$BR^{commit}")" || { why "branch $BR does not exist in $REPO"; return 1; }
  commits="$(commits_of 2>/dev/null)" || { why "cannot list the commits of $BR over $WORK in $REPO (is the working branch there?)"; return 1; }
  VERIFIED_HEAD="$head"
  [[ -n "$commits" ]] || return 0   # nothing of its own: nothing to check
  if [[ -n "$APPROVED" && "$head" != "$APPROVED"* ]]; then
    why "the head of $BR is $(git -C "$REPO" rev-parse --short "$head"), not the approved $APPROVED: what came after the review has to be reviewed"
  fi
  w="$(worktree_of "$REPO")"
  if [[ -n "$w" && -n "$(git -C "$w" status --porcelain --untracked-files=no)" ]]; then
    why "$w has uncommitted changes: what is integrated is the branch, not the folder"
  fi
  ch="$(changes_dir)/$ID"
  if [[ ! -f "$ch/tasks.md" ]]; then
    # an ad-hoc task: no artifacts, the approved head comes in the call
    [[ -n "$APPROVED" ]] || why "$BR has no change folder (${ch#"$PROJ"/}): an ad-hoc task is integrated with --approved <sha>, the head the reviewer approved"
    [[ -z "$WHY" ]]; return
  fi
  recorded="$(grep -E '<!--[[:space:]]*(commits|applied):' "$ch/tasks.md" | hex_words | tr '\n' ' ')"
  if [[ -f "$ch/review-report.md" ]]; then
    # the round's own lines start at column 0; the same words quoted inside a finding do not count
    reviewed="$(grep -E '^Commits reviewed:' "$ch/review-report.md" | hex_words | tr '\n' ' ')"
    last="$(grep -E '^Result:' "$ch/review-report.md" | tail -n 1 | sed -E 's/^Result:[[:space:]]*//')"
    [[ "$last" == APPROVED* ]] || why "the last review round is not APPROVED (Result: ${last:-missing})"
  else
    reviewed=""
    why "${ch#"$PROJ"/}/review-report.md does not exist: nothing was reviewed"
  fi
  for c in $commits; do
    cited "$c" "$recorded" || why "commit $(git -C "$REPO" log -1 --format='%h %s' "$c") is not recorded in tasks.md (commits or applied marker)"
    cited "$c" "$reviewed" || why "commit $(git -C "$REPO" log -1 --format='%h %s' "$c") is not in any \"Commits reviewed:\" line of review-report.md"
  done
  # the gate line that cites the head, and its codes
  while IFS= read -r gate; do
    g="$(printf '%s' "$gate" | sed -E 's/.*<!--[[:space:]]*gate:[[:space:]]*//; s/[[:space:]]*-->.*//')"
    gsha="${g%% *}"
    [[ "$gsha" =~ ^[0-9a-f]{7,40}$ && "$head" == "$gsha"* ]] || continue
    ok=1; pairs=0
    for pair in ${g#"$gsha"}; do
      pairs=$((pairs + 1))
      case "$pair" in
        *=*) [[ "${pair#*=}" == 0 ]] || why "the gate recorded at $gsha is red ($pair)" ;;
        *) why "the gate line at $gsha has a word that is not a name=code pair ($pair)" ;;
      esac
    done
    [[ $pairs -gt 0 ]] || why "the gate line at $gsha has no result (name=code pairs)"
  done < <(grep -E '<!--[[:space:]]*gate:' "$ch/tasks.md" || true)
  [[ $ok -eq 1 ]] || why "no gate line of tasks.md cites the head $(git -C "$REPO" rev-parse --short "$head"): run the gate on it and record it"
  # the test levels declared at the head: the four of them, none failed, a skipped one with its reason
  while IFS= read -r gate; do
    g="$(printf '%s' "$gate" | sed -E 's/.*<!--[[:space:]]*tests:[[:space:]]*//; s/[[:space:]]*-->.*//')"
    gsha="${g%% *}"
    [[ "$gsha" =~ ^[0-9a-f]{7,40}$ && "$head" == "$gsha"* ]] || continue
    tok=1; reason=""
    case "$g" in *·*) reason="${g#*·}"; g="${g%%·*}" ;; esac
    for tier in unit integration contract e2e; do
      st="" pairs=0
      for pair in ${g#* }; do case "$pair" in "$tier="*) st="${pair#*=}"; pairs=$((pairs + 1)) ;; esac; done
      [[ $pairs -le 1 ]] || { why "the tests line at $gsha says $tier more than once"; continue; }
      case "$st" in
        passed|n/a) ;;
        failed) why "the tests line at $gsha records $tier=failed" ;;
        skipped) case "$reason" in *"$tier:"*) ;; *) why "the tests line at $gsha skips $tier without a reason (after \" · \": $tier: <why it did not run>)" ;; esac ;;
        "") why "the tests line at $gsha does not say $tier (unit, integration, contract and e2e, each passed, failed, skipped or n/a)" ;;
        *) why "the tests line at $gsha has an unknown state ($tier=$st)" ;;
      esac
    done
  done < <(grep -E '<!--[[:space:]]*tests:' "$ch/tasks.md" || true)
  [[ $tok -eq 1 ]] || why "no tests line of tasks.md cites the head $(git -C "$REPO" rev-parse --short "$head"): record <!-- tests: <sha> unit=… integration=… contract=… e2e=… -->"
  # validation: section 3 has tasks (a report approved at this head) or the waiver line; neither is not a waiver
  sec3="$(awk '/^## /{ on = ($2 ~ /^3/) } on' "$ch/tasks.md")"
  if grep -qE '^[[:space:]]*([-*]|[0-9]+[.)])[[:space:]]*\[.?\]' <<< "$sec3"; then
    if [[ -f "$ch/validation-report.md" ]]; then
      # the verdict is on the report's title line (or on a line of its own); the word quoted in a bug does not count
      val="$(grep -E '^(# .*[[:space:]])?Result:[[:space:]]*[A-Z]+' "$ch/validation-report.md" | tail -n 1 | sed -E 's/.*Result:[[:space:]]*([A-Z]+).*/\1/')"
      [[ "$val" == APPROVED ]] || why "the validation is not APPROVED (Result: ${val:-missing})"
      vat="$(grep -E '^Validated at:' "$ch/validation-report.md" | hex_words | tr '\n' ' ')"
      cited "$head" "$vat" || why "validation-report.md was not written for the head $(git -C "$REPO" rev-parse --short "$head") (its \"Validated at:\" line): what changed after the validation has to be validated"
    else
      why "section 3 has validation tasks and ${ch#"$PROJ"/}/validation-report.md does not exist"
    fi
  elif ! grep -qE '^[[:space:]]*Validation waived by ' <<< "$sec3"; then
    why "section 3 of tasks.md has neither validation tasks nor the waiver line (Validation waived by <who> on <date>: <reason>)"
  fi
  [[ -z "$WHY" ]]
}

case "$CMD" in
  open)
    front "$FRONT"
    have="$(worktree_of "$REPO")"
    if [[ -z "$have" ]]; then
      ignore_worktrees
      mkdir -p "$WT"
      if git -C "$REPO" show-ref --verify --quiet "refs/heads/$BR"; then
        git -C "$REPO" worktree add -q "$ROOT" "$BR"
      else
        git -C "$REPO" worktree add -q -b "$BR" "$ROOT" "$WORK"
      fi
      # .env and friends are not versioned: the worktree starts with a copy from the main checkout
      for f in .env .env.local .env.development.local .env.test.local; do
        [[ -f "$REPO/$f" && ! -e "$ROOT/$f" ]] && cp "$REPO/$f" "$ROOT/$f"
      done
      echo "wt: created $BR from $WORK; install the dependencies before the first gate" >&2
    elif [[ "$have" != "$ROOT" ]]; then
      ROOT="$have"; [[ "$CODE" == "$WT/$ID"* ]] && CODE="$have${CODE#"$WT/$ID"}"
    fi
    echo "$CODE"
    ;;
  where)
    while read -r r; do
      w="$(worktree_of "$r")"; [[ -n "$w" ]] && echo "$w $BR"
    done < <(repos)
    ;;
  manifest)
    # one block per repository that has the change branch (a front named: only its repository)
    seen=" "; fronts="backend frontend"; [[ -n "$FRONT" ]] && fronts="$FRONT"
    for f in $fronts; do
      if [[ -z "$FRONT" ]]; then
        case "$f" in backend) [[ "${HAS_BACKEND:-0}" == 1 ]] || root_is_repo || continue ;; frontend) [[ "${HAS_FRONTEND:-0}" == 1 ]] || continue ;; esac
      fi
      front "$f"
      case "$seen" in *" $REPO "*) continue ;; esac
      seen="$seen$REPO "
      git -C "$REPO" show-ref --verify --quiet "refs/heads/$BR" || { [[ -z "$FRONT" ]] && continue; die "branch $BR does not exist in $REPO"; }
      manifest
    done
    ;;
  verify)
    front "$FRONT"
    git -C "$REPO" show-ref --verify --quiet "refs/heads/$BR" || die "branch $BR does not exist in $REPO"
    manifest
    if verify; then echo "ok $BR may be integrated into $WORK"
    else printf 'wt: %s cannot be integrated into %s:\n%s' "$BR" "$WORK" "$WHY" >&2; exit 1; fi
    ;;
  integrate)
    front "$FRONT"
    git -C "$REPO" show-ref --verify --quiet "refs/heads/$BR" || die "branch $BR does not exist in $REPO"
    cur="$(git -C "$REPO" branch --show-current)"
    [[ "$cur" == "$WORK" ]] || die "the main checkout of $REPO is on '$cur', not on '$WORK'; nothing integrated (hand back to the orchestrator)"
    if git -C "$REPO" merge-base --is-ancestor "refs/heads/$BR" HEAD; then
      # nothing left to merge: a repeated call, the other front of a shared branch, or a branch with no commits
      if has_commits "$REPO"; then
        echo "wt: $BR is already integrated into $WORK; nothing to do" >&2
        tip="$(git -C "$REPO" rev-parse "refs/heads/$BR")"
        # no early exit in awk: on a long history it would close the pipe on git and end the script
        m="$(git -C "$REPO" rev-list --first-parent --parents HEAD | awk -v t="$tip" '$3 == t && m == "" { m = $1 } END { print m }')"
        gate_after "${m:-HEAD}"
        git -C "$REPO" rev-parse --short "${m:-HEAD}"
      else
        echo "wt: $BR has no commits of its own; nothing to integrate" >&2
        git -C "$REPO" rev-parse --short HEAD
      fi
      exit 0
    fi
    if ! verify; then
      printf 'wt: %s cannot be integrated into %s; nothing was integrated (hand back to the orchestrator):\n%s' "$BR" "$WORK" "$WHY" >&2
      exit 1
    fi
    # what is merged is the commit that was checked, not whatever the branch name points at by now
    if ! out="$(git -C "$REPO" merge -q --no-ff --no-edit -m "Merge $BR" "$VERIFIED_HEAD" 2>&1)"; then
      git -C "$REPO" merge --abort 2>/dev/null || true
      echo "$out" >&2
      if grep -q CONFLICT <<< "$out"; then why="conflict"; else why="the merge failed (git output above)"; fi
      die "$why integrating $BR into $WORK; nothing was integrated (hand back to the orchestrator)"
    fi
    gate_after HEAD
    git -C "$REPO" rev-parse --short HEAD
    ;;
  close)
    # with a front: only its repository. In a repository the fronts share, the worktree is the same one
    if [[ -n "$FRONT" ]]; then front "$FRONT"; targets="$REPO"; else targets="$(repos)"; fi
    while read -r r; do
      [[ -n "$r" ]] || continue
      w="$(worktree_of "$r")"
      if git -C "$r" show-ref --verify --quiet "refs/heads/$BR"; then
        if ! git -C "$r" merge-base --is-ancestor "$BR" HEAD; then
          echo "wt: $BR in $r is not integrated yet; worktree and branch kept" >&2
          continue
        fi
        # an ancestor of the work branch is not always an integrated change: a branch just opened is one too
        if [[ -z "$FRONT" ]] && ! has_commits "$r"; then
          echo "wt: $BR in $r has no commits; worktree and branch kept (to remove it: wt.sh close $ID <front>)" >&2
          continue
        fi
      fi
      if [[ -n "$w" ]]; then
        [[ -z "$(git -C "$w" status --porcelain)" ]] || die "$w has uncommitted changes; not removed"
        git -C "$r" worktree remove "$w"
        echo "wt: removed $w" >&2
      fi
      if git -C "$r" show-ref --verify --quiet "refs/heads/$BR"; then
        git -C "$r" branch -q -d "$BR" && echo "wt: deleted $BR in $r" >&2
      fi
    done <<< "$targets"
    rmdir "$WT" 2>/dev/null || true
    ;;
  *) die "unknown command: '$CMD' (open, where, manifest, verify, integrate, close)" ;;
esac
