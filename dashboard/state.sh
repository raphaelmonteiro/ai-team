#!/usr/bin/env bash
# ai-team — declared state. The only writer of the `<!-- state: … -->` line in a change's tasks.md header:
# agents run this instead of editing the line by hand. It checks the stage and who it waits for against the
# lists the dashboard accepts, refuses a move the cycle does not allow (build straight to integration, say),
# stamps `since` with the real UTC clock and rewrites the line in place (one line, duplicates removed; added
# under the title when missing). The dashboard and `/team resume` read that line first.
#
# usage (from the project root or any of its worktrees):
#   .claude/ai-team/dashboard/state.sh <change-id> <stage> <who> [note...]
#   .claude/ai-team/dashboard/state.sh <change-id> close <dev> [note...]
#   .claude/ai-team/dashboard/state.sh --force <change-id> <stage> <who> <reason...>
#   .claude/ai-team/dashboard/state.sh --show <change-id>
#   e.g. .claude/ai-team/dashboard/state.sh add-invoice build builder
#        .claude/ai-team/dashboard/state.sh add-invoice close builder
#        .claude/ai-team/dashboard/state.sh add-invoice fix builder "R3 and R5"
#
# stage: spec approval build review fix validation integration archived
# who:   developer orchestrator spec-writer provisioner builder integrator reviewer validator queue
# dev:   provisioner builder integrator
#
# Allowed moves (the same stage again, with another `who` or note, is always allowed):
#   any stage but archived → spec           (rethink the approach)
#   spec → approval          approval → build | archived
#   build → review           review → fix | validation | integration | build
#   fix → review | build     validation → fix | integration | build
#   integration → archived | fix
# Anything else needs --force with a reason, which goes into the note.
#
# Open fronts. Several devs can work on a change at once, so one of them finishing is not the change being ready
# for review. `build <dev>` and `fix <dev>` add the dev to the open fronts, kept in a line of their own right under
# the state line (`<!-- fronts: builder, integrator -->`, written only here; the state line keeps its format).
# `close <dev>` takes the dev out and moves the change to `review` (waiting: reviewer) only when no front is left
# open and sections 0, 1 and 2 have no `[ ]` task; otherwise the stage stays, waiting for the front still open or,
# with open tasks and nobody on them, for the orchestrator. A repeated `close`, or one outside build and fix, changes
# nothing and exits 0. `review` asked directly (older agent files) is accepted with at most one front open and no
# open task, and refused (exit 3) otherwise. Any other stage clears the fronts.
#
# Concurrent runs. The file is read, changed and replaced under a lock (the file `tasks.md.lock` next to it, taken
# over when its process is gone or after 30 s; a run that lost the lock writes nothing); right before the
# replacement tasks.md is compared with what was read, and the run starts over when someone edited it meanwhile;
# the replacement is one rename, so a reader sees the old file or the new one, never half of it, and the
# permissions are kept.
#
# exit: 0 written (or shown, or nothing to do), 2 wrong call, 3 move refused, 4 tasks.md not found, not writable
# or locked by another run for too long.
set -u
STAGES="spec approval build review fix validation integration archived"
WHO="developer orchestrator spec-writer provisioner builder integrator reviewer validator queue"
DEVS="provisioner builder integrator"
self=".claude/ai-team/dashboard/state.sh"
usage() {
  echo "usage: $self <change-id> <stage> <who> [note...]" >&2
  echo "       $self <change-id> close <dev> [note...]" >&2
  echo "       $self --force <change-id> <stage> <who> <reason...>" >&2
  echo "       $self --show <change-id>" >&2
  echo "stage: ${STAGES// / | }" >&2
  echo "who:   ${WHO// / | }" >&2
  echo "dev:   ${DEVS// / | }" >&2
  exit 2
}
in_list() { case " $2 " in *" $1 "*) return 0 ;; esac; return 1; }

# every move from $1, for the messages: the same stage, spec (unless it is spec) and the table
moves_from() { local s="$1 (same)"; [[ "$1" != spec ]] && s="$s spec"; echo "$s $(allowed_from "$1")" | sed 's/ $//'; }

# next stages allowed from $1 (besides the same stage and spec)
allowed_from() {
  case "$1" in
    spec) echo "approval" ;;
    approval) echo "build archived" ;;
    build) echo "review" ;;
    review) echo "fix validation integration build" ;;
    fix) echo "review build" ;;
    validation) echo "fix integration build" ;;
    integration) echo "archived fix" ;;
    *) echo "" ;;
  esac
}

force=0 show=0 closing=0
case "${1:-}" in
  --force) force=1; shift ;;
  --show) show=1; shift ;;
  -h|--help) usage ;;
esac

change="${1:-}"
[[ "$change" =~ ^[a-z0-9][a-z0-9._-]{0,99}$ && "$change" != "archive" ]] || usage
if [[ $show -eq 0 ]]; then
  [[ $# -ge 3 ]] || usage
  stage="$2" who="$3"; shift 3
  note="$*"
  if [[ "$stage" == close ]]; then
    [[ $force -eq 0 ]] || { echo "state: close takes no --force (it never refuses)" >&2; exit 2; }
    in_list "$who" "$DEVS" || { echo "state: close takes the dev whose front closes, one of: $DEVS" >&2; exit 2; }
    closing=1
  else
    in_list "$stage" "$STAGES" || { echo "state: stage \"$stage\" is not one of: $STAGES" >&2; exit 2; }
    in_list "$who" "$WHO" || { echo "state: who \"$who\" is not one of: $WHO" >&2; exit 2; }
  fi
  if [[ $force -eq 1 && -z "${note// /}" ]]; then echo "state: --force needs a reason (it goes into the note)" >&2; exit 2; fi
  # one line, nothing that closes the comment early
  note="$(printf '%s' "$note" | tr '\r\n\t' '   ' | sed -e 's/-->/->/g' -e 's/  */ /g' -e 's/^ //' -e 's/ $//')"
  note="${note:0:200}"
fi

# the main checkout: the OpenSpec artifacts live there, never in a worktree
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root=""
common="$(git -C "$here" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
[[ -n "$common" && "$(basename "$common")" == ".git" ]] && root="$(dirname "$common")"
[[ -n "$root" ]] || root="$(cd "$here/../../.." && pwd)"   # .claude/ai-team/dashboard/ → project root

# where the changes are: OPENSPEC_HOME in the conf, else the first of .ai-team/openspec, openspec that exists
home=""
conf="$root/.claude/ai-team.conf"
[[ -f "$conf" ]] && home="$(sed -n "s/^OPENSPEC_HOME=['\"]\{0,1\}\([^'\"]*\)['\"]\{0,1\}$/\1/p" "$conf" | tail -n 1)"
case "$home" in
  .ai-team) base="$root/.ai-team/openspec/changes" ;;
  .) base="$root/openspec/changes" ;;
  *) if [[ -d "$root/.ai-team/openspec" ]]; then base="$root/.ai-team/openspec/changes"
     elif [[ -d "$root/openspec" ]]; then base="$root/openspec/changes"
     else base="$root/.ai-team/openspec/changes"; fi ;;
esac
file="$base/$change/tasks.md"
rel="${file#"$root"/}"
[[ -f "$file" ]] || { echo "state: $rel not found (create the change's tasks.md first)" >&2; exit 4; }

# current line: the first `<!-- state: … -->` before the first `## ` section
state_of() { awk '/^## /{exit} /<!--[[:space:]]*state[[:space:]]*:/{print; exit}' "$1"; }
stage_of() {   # state line → its stage, empty when it is not one of the list (an invalid line is repaired by any move)
  local st; st="$(printf '%s' "$1" | sed -n 's/.*<!--[[:space:]]*state[[:space:]]*:[[:space:]]*\([a-z-]*\).*/\1/p')"
  if in_list "$st" "$STAGES"; then echo "$st"; fi
}
waiting_of() { printf '%s' "$1" | sed -n 's/.*waiting[[:space:]]*:[[:space:]]*\([a-z-]*\).*/\1/p'; }
note_of() { printf '%s' "$1" | sed -n 's/.* · note:[[:space:]]*\(.*[^[:space:]]\)[[:space:]]*-->.*/\1/p'; }
# the open fronts of the header (`<!-- fronts: a, b -->`), space separated, only known devs, no repeats
fronts_of() {
  awk '/^## /{exit} /<!--[[:space:]]*fronts[[:space:]]*:/{ sub(/.*<!--[[:space:]]*fronts[[:space:]]*:/, ""); sub(/-->.*/, ""); gsub(/,/, " "); print; exit }' "$1" |
    tr -s ' \t' '\n\n' | awk -v devs=" $DEVS " 'NF && index(devs, " " $0 " ") && !seen[$0]++ { printf "%s%s", (n++ ? " " : ""), $0 }'
}
without() { local out="" f; for f in $2; do [[ "$f" == "$1" ]] || out="${out:+$out }$f"; done; echo "$out"; }   # dev, list
# the ids of the `[ ]` tasks of sections 0, 1 and 2 (implementation), space separated
open_tasks() {
  awk '/^## /{ on = ($2 ~ /^[012][.]?$/); next }
       on && /^[[:space:]]*[-*][[:space:]]+\[ \]/ { id = $0; sub(/^[[:space:]]*[-*][[:space:]]+\[ \][[:space:]]*/, "", id); sub(/[[:space:]].*/, "", id); printf "%s%s", (n++ ? " " : ""), (id == "" ? "?" : id) }' "$1"
}

if [[ $show -eq 1 ]]; then
  current="$(state_of "$file")"; cur_stage="$(stage_of "$current")"
  if [[ -n "$current" ]]; then echo "$current"; else echo "state: $rel has no state line"; fi
  open="$(fronts_of "$file")"; [[ -n "$open" ]] && echo "open fronts: ${open// /, }"
  if [[ "$cur_stage" == "archived" ]]; then echo "next: none (archived)"
  elif [[ -n "$cur_stage" ]]; then echo "next: $(moves_from "$cur_stage")"; fi
  exit 0
fi

[[ -w "$file" ]] || { echo "state: $rel is not writable" >&2; exit 4; }

# one writer at a time: a lock file next to tasks.md holding "<pid> <epoch>" of whoever holds it. The shell
# creates it itself, with noclobber (an exclusive create): a mkdir is not used because some implementations
# report success when the folder is already there, and then two runs hold the lock
lock="$file.lock" locked=0 snap="" new=""
lock_mine() { local l; l="$(cat "$lock" 2>/dev/null || true)"; [[ "${l%% *}" == "$$" ]]; }
take_lock() { ( set -o noclobber; printf '%s %s\n' "$$" "$(date +%s)" > "$lock" ) 2>/dev/null; }
cleanup() { rm -f "${snap:-}" "${new:-}" 2>/dev/null; if [[ $locked -eq 1 ]] && lock_mine; then rm -f "$lock"; fi; return 0; }
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
wait_s="${AI_TEAM_STATE_WAIT_S:-10}"; [[ "$wait_s" =~ ^[0-9]+$ ]] || wait_s=10
tries=$((wait_s * 10)); held_re='^[0-9]+ [0-9]+$'
while ! take_lock; do
  held="$(cat "$lock" 2>/dev/null || true)"; pid="${held%% *}"; at="${held##* }"; now="$(date +%s)"
  stale=0
  if [[ "$held" =~ $held_re ]]; then
    if ! kill -0 "$pid" 2>/dev/null; then stale=1; fi          # its process is gone
    if (( now - at > 30 )); then stale=1; fi                   # or it has held it too long
  elif [[ -e "$lock" && -n "$(find "$lock" -mmin +1 2>/dev/null)" ]]; then
    stale=1; pid=""                                            # nobody wrote who holds it, for over a minute
  else pid=""
  fi
  if [[ $stale -eq 1 ]]; then
    # the stale lock is taken away by a rename. If what the rename took is not the lock judged stale (another run
    # had already taken over), it goes back, without replacing a lock created in between
    if mv "$lock" "$lock.stale.$$" 2>/dev/null; then
      if [[ "$(cat "$lock.stale.$$" 2>/dev/null || true)" != "$held" ]]; then ln "$lock.stale.$$" "$lock" 2>/dev/null || true; fi
      rm -rf "$lock.stale.$$"
    fi
    continue
  fi
  if (( tries <= 0 )); then echo "state: $rel is locked by another state.sh${pid:+ (pid $pid)}; nothing written, run it again" >&2; exit 4; fi
  tries=$((tries - 1)); sleep 0.1
done
locked=1

# one attempt: read tasks.md, decide, build the new file. Returns 0 when there is something to write (in $new),
# 10 when there is nothing to write; exits on a refusal. Reads the snapshot in $snap, never the live file twice.
attempt() {
  local current cur_stage cur_who open left pending ok to_stage to_who line n="$note"   # n: this attempt's note
  current="$(state_of "$snap")"; cur_stage="$(stage_of "$current")"; cur_who="$(waiting_of "$current")"
  open="$(fronts_of "$snap")"
  case "$cur_stage" in build|fix) ;; *) open="" ;; esac     # fronts only mean something while the devs work
  to_stage="$stage" to_who="$who"

  if [[ $closing -eq 1 ]]; then
    case "$cur_stage" in
      build|fix) ;;
      *) msg="state: $change is in \"${cur_stage:-no stage}\"; no front to close, nothing changed"; return 10 ;;
    esac
    left="$(without "$who" "$open")"
    pending="$(open_tasks "$snap")"
    if [[ -n "$left" ]]; then
      # another front still works: the stage stays, waiting for it
      to_stage="$cur_stage"; to_who="$cur_who"
      in_list "$cur_who" "$left" || to_who="${left%% *}"
      open="$left"
      [[ -n "$n" ]] || n="$(note_of "$current")"      # the round's note is still about the front that is left
      msg="state: $change stays in $cur_stage (waiting: $to_who; fronts still open: ${left// /, })"
      if [[ "$to_who" == "$cur_who" ]]; then keep_line=1; fi
    elif [[ -n "$pending" ]]; then
      # nobody is on the tasks left: the orchestrator hands the next section to its dev
      to_stage="$cur_stage"; to_who="orchestrator"; open=""
      [[ -n "$n" ]] || n="open tasks: ${pending:0:120}"
      msg="state: $change stays in $cur_stage (waiting: orchestrator; sections 0 to 2 still have open tasks: $pending)"
    else
      to_stage="review"; to_who="reviewer"; open=""
      msg=""
    fi
  else
    if [[ -n "$cur_stage" && "$stage" != "$cur_stage" && $force -eq 0 ]]; then
      ok=0
      if [[ "$cur_stage" != "archived" && "$stage" == "spec" ]]; then ok=1
      elif in_list "$stage" "$(allowed_from "$cur_stage")"; then ok=1; fi
      if [[ $ok -eq 0 ]]; then
        if [[ "$cur_stage" == "archived" ]]; then
          echo "state: $change is archived; nothing moves it (use --force with a reason if this is really wanted)" >&2
        else
          echo "state: $change is in \"$cur_stage\"; \"$stage\" is not a move from there." >&2
          echo "       allowed: $(moves_from "$cur_stage")" >&2
          echo "       if the cycle really needs it: $self --force $change $stage $who <reason>" >&2
        fi
        exit 3
      fi
    fi
    # the review starts when every front has closed and nothing is left to implement
    if [[ "$stage" == review && $force -eq 0 ]] && { [[ "$cur_stage" == build || "$cur_stage" == fix ]]; }; then
      pending="$(open_tasks "$snap")"
      # shellcheck disable=SC2086
      set -- $open
      if [[ $# -gt 1 ]]; then
        echo "state: $change has ${#} fronts open (${open// /, }); it goes to review when the last one closes." >&2
        echo "       each dev runs: $self $change close <dev>" >&2
        exit 3
      fi
      if [[ -n "$pending" ]]; then
        echo "state: $change still has open tasks in sections 0 to 2 ($pending); it is not ready for review." >&2
        echo "       a dev that finished its part runs: $self $change close <dev>" >&2
        echo "       if the cycle really needs it: $self --force $change review $who <reason>" >&2
        exit 3
      fi
    fi
    case "$stage" in
      build|fix) if in_list "$who" "$DEVS" && ! in_list "$who" "$open"; then open="${open:+$open }$who"; fi ;;
      *) open="" ;;
    esac
    msg=""
  fi

  since="$(date -u +%Y-%m-%dT%H:%MZ)"
  line="<!-- state: $to_stage · waiting: $to_who · since: $since"
  [[ -n "$n" ]] && line="$line · note: $n"
  line="$line -->"
  [[ "${keep_line:-0}" -eq 1 && -n "$current" ]] && line="$current"      # nothing of the line changed: its clock stays
  fronts=""; [[ -n "$open" ]] && fronts="<!-- fronts: ${open// /, } -->"
  [[ -n "$msg" ]] || msg="state: $change ${cur_stage:-none} → $to_stage (waiting: $to_who, since $since)${n:+ · note: $n}"

  # replace the first state line of the header, drop any other there and any fronts line; the fronts line goes
  # right under it. No state line: add it under the `# ` title (or on top when there is none)
  STATE_LINE="$line" FRONTS_LINE="$fronts" awk '
    BEGIN { line = ENVIRON["STATE_LINE"]; fronts = ENVIRON["FRONTS_LINE"]; n = 0; has = 0 }
    { rows[++n] = $0 }
    function put() { print line; if (fronts != "") print fronts }
    END {
      for (i = 1; i <= n; i++) { if (rows[i] ~ /^## /) break; if (rows[i] ~ /<!--[[:space:]]*state[[:space:]]*:/) { has = 1; break } }
      title = 0
      if (!has) for (i = 1; i <= n; i++) { if (rows[i] ~ /^## /) break; if (rows[i] ~ /^# /) { title = i; break } }
      if (!has && title == 0) put()
      done = 0; header = 1
      for (i = 1; i <= n; i++) {
        if (rows[i] ~ /^## /) header = 0
        if (header && rows[i] ~ /<!--[[:space:]]*fronts[[:space:]]*:/) continue
        if (header && rows[i] ~ /<!--[[:space:]]*state[[:space:]]*:/) { if (!done) { put(); done = 1 } ; continue }
        print rows[i]
        if (i == title) { print ""; put() }
      }
    }
  ' "$snap" > "$new" || { echo "state: could not rewrite $rel" >&2; exit 4; }
  return 0
}

msg="" keep_line=0 round=0
while :; do
  round=$((round + 1))
  # the snapshot this attempt decides on, and the new file, both next to tasks.md (same filesystem: the rename
  # is atomic) and with its permissions
  snap="$(mktemp "$file.XXXXXX")" && cp -p "$file" "$snap" || { echo "state: cannot write next to $rel" >&2; exit 4; }
  new="$(mktemp "$file.XXXXXX")" && cp -p "$file" "$new" || { echo "state: cannot write next to $rel" >&2; exit 4; }
  keep_line=0
  attempt; rc=$?
  if [[ $rc -eq 10 ]]; then echo "$msg"; exit 0; fi
  [[ -n "${AI_TEAM_STATE_PAUSE_S:-}" ]] && sleep "$AI_TEAM_STATE_PAUSE_S"   # tests: time for another writer to get in
  # a run whose lock was taken from it (held too long, or judged stale by mistake) writes nothing
  lock_mine || { echo "state: lost the lock on $rel to another state.sh; nothing written, run it again" >&2; exit 4; }
  if cmp -s "$file" "$snap"; then
    if cmp -s "$new" "$snap"; then rm -f "$new"; new=""          # nothing to change (a repeated close)
    elif [[ -L "$file" ]]; then cat "$new" > "$file" || { echo "state: could not rewrite $rel" >&2; exit 4; }   # a link keeps pointing where it did
    else mv -f "$new" "$file" || { echo "state: could not rewrite $rel" >&2; exit 4; }; new=""
    fi
    break
  fi
  # tasks.md changed since it was read (someone ticked a task): decide again on what is there now
  rm -f "$snap" "$new"; snap="" new=""
  if (( round >= 20 )); then echo "state: $rel keeps changing; nothing written, run it again" >&2; exit 4; fi
done
echo "$msg"
