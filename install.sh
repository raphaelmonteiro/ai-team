#!/usr/bin/env bash
# ai-team — installs the Claude Code agent team in a project,
# reading the project and configuring the agents for it.
#
# Usage (remote, no clone):
#   curl -fsSL https://raw.githubusercontent.com/raphaelmonteiro/ai-team/main/install.sh | bash
#   curl -fsSL .../install.sh | bash -s -- --detect-only
#   curl -fsSL .../install.sh | bash -s -- --set BACKEND_BRANCH=develop --no-openspec
#
# Usage (cloned repo):
#   ./install.sh [options] [project-dir]
#
# Generic profile flow (default):
#   1. lib/detect.sh reads the project (manifests, Makefile, docker-compose, git, docs)
#   2. writes what it found to .claude/ai-team.conf (edit freely)
#   3. generates .claude/project-context.md from the conf
#   4. renders the agents from templates/agents/*.md with the conf variables
#
# Options:
#   --profile NAME     generic (default, detects and renders) | name under profiles/
#   --detect-only      only runs the detector and prints the conf; writes nothing
#   --reconfigure      ignores the existing ai-team.conf and detects again
#   --render           only re-renders agents and context from the existing conf (after bringing
#                      the conf to the current version: lib/migrate.sh, copy in ai-team.conf.bak-ai-team)
#   --check            writes nothing: says whether the installed dashboard and the conf are behind this
#                      source and which generated files were hand-edited; exit 1 when something is behind
#   --set K=V          overrides a conf variable (repeatable; written to the conf),
#                      e.g. --set OUTPUT_LANGUAGE=pt-BR (output language of the agents; default en),
#   --agents a,b,c     installs only these agents (default: all that apply)
#   --no-agents        installs no agents
#   --no-openspec      skips openspec init (openspec-* skills and /opsx:* commands;
#                      --no-skills and --no-commands do the same)
#   --openspec-move    moves a root openspec/ to .ai-team/openspec/ (git mv when tracked); without it, a
#                      project that already keeps openspec/ at the root is asked in the terminal and, with
#                      no terminal or --yes, keeps it there. A new project gets .ai-team/ (no question)
#   --no-dashboard     skips the dashboard (.claude/ai-team/dashboard: node server.mjs)
#   --hub-team TEAM    registers the project in the hub, under team TEAM (writes HUB_TEAM to the conf;
#                      without the option and with an existing hub, asks in the terminal)
#   --hub FILE         hub registry (default: $AI_TEAM_HUB or ~/.config/ai-team/hub.json)
#   --ntfy-topic T     phone notifications through ntfy on topic T (machine config, ~/.config/ai-team/notify.json;
#                      without the option and without a config, asks in the terminal; "new" generates a random topic)
#   --statusline W     status line (project · branch · model and effort · context · prompt cache) in
#                      W = project (.claude/settings.json) | global (~/.claude/settings.json, all your projects) | no;
#                      without the option and with none set yet, asks in the terminal. A statusLine already
#                      in the target file is kept
#   --code-mode W      Claude Code's experimental Code Mode: W = global (CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1 in
#                      ~/.claude/settings.json; Claude Code ignores it in project settings) | no; without the
#                      option and with it not set yet, asks in the terminal
#   --max-workers W    test workers on this machine, AI_TEAM_MAX_WORKERS in .claude/settings.local.json (out of git):
#                      W = a number | auto (from this machine's memory and cores) | no (leave it alone); without the
#                      option, auto once, when a test command reads it and it is not set yet
#   --yes              asks nothing (uses what was detected and the options)
#   --default-agent X  every session starts as agent X ({"agent": "X"} in settings.json).
#                      Default: none; the team comes in with /team or claude --agent orchestrator
#   --no-settings      does not touch settings.json
#   --force            overwrites existing files (default: skips and warns)
#   --ref REF          repo branch/tag (default: main)
#   --dry-run          only shows what it would do
#   -h, --help
set -euo pipefail

REPO="${AI_TEAM_REPO:-raphaelmonteiro/ai-team}"
REF="main"
TARGET="."
PROFILE="generic"
AGENTS=""
DO_AGENTS=1 DO_OPENSPEC=1 DO_SETTINGS=1 DO_DASHBOARD=1
DEFAULT_AGENT=""
FORCE=0 DRY=0 DETECT_ONLY=0 RECONFIGURE=0 RENDER_ONLY=0 YES=0 CHECK=0 OPENSPEC_MOVE=0
HUB_TEAM_OPT="" HUB_FILE="${AI_TEAM_HUB:-}" NTFY_TOPIC="" STATUSLINE_OPT="" CODE_MODE_OPT="" MAX_WORKERS_OPT=""
SETS=()

usage() { sed -n '2,/^set -euo/p' "$0" | grep '^#' | sed 's/^# \{0,1\}//'; exit 0; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile) PROFILE="$2"; shift 2 ;;
    --detect-only) DETECT_ONLY=1; shift ;;
    --reconfigure) RECONFIGURE=1; shift ;;
    --render) RENDER_ONLY=1; shift ;;
    --check) CHECK=1; shift ;;
    --set) SETS+=("$2"); shift 2 ;;
    --agents) AGENTS="$2"; shift 2 ;;
    --no-agents) DO_AGENTS=0; shift ;;
    --no-openspec|--no-skills|--no-commands) DO_OPENSPEC=0; shift ;;
    --openspec-move) OPENSPEC_MOVE=1; shift ;;
    --no-dashboard) DO_DASHBOARD=0; shift ;;
    --hub-team) HUB_TEAM_OPT="$2"; shift 2 ;;
    --hub) HUB_FILE="$2"; shift 2 ;;
    --ntfy-topic) NTFY_TOPIC="$2"; shift 2 ;;
    --statusline) STATUSLINE_OPT="$2"; shift 2 ;;
    --code-mode) CODE_MODE_OPT="$2"; shift 2 ;;
    --max-workers) MAX_WORKERS_OPT="$2"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    --default-agent) DEFAULT_AGENT="$2"; shift 2 ;;
    --no-settings) DO_SETTINGS=0; shift ;;
    --force) FORCE=1; shift ;;
    --ref) REF="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) usage ;;
    -*) echo "unknown option: $1" >&2; exit 1 ;;
    *) TARGET="$1"; shift ;;
  esac
done

case "$STATUSLINE_OPT" in ""|project|global|no) ;; *) echo "--statusline: project, global or no (got '$STATUSLINE_OPT')" >&2; exit 1 ;; esac
case "$CODE_MODE_OPT" in
  ""|global|no) ;;
  project) echo "--code-mode project: Claude Code ignores CLAUDE_CODE_EXPERIMENTAL_CODE_MODE in project settings (a cloned repo cannot turn it on); use --code-mode global" >&2; exit 1 ;;
  *) echo "--code-mode: global or no (got '$CODE_MODE_OPT')" >&2; exit 1 ;;
esac

[[ "$MAX_WORKERS_OPT" =~ ^(auto|no|[1-9][0-9]{0,2})?$ ]] || { echo "--max-workers: a number, auto or no (got '$MAX_WORKERS_OPT')" >&2; exit 1; }

log()  { printf '\033[1;34m▸\033[0m %s\n' "$*" >&2; }
warn() { printf '\033[1;33m!\033[0m %s\n' "$*" >&2; }
ok()   { printf '\033[1;32m✓\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m✗\033[0m %s\n' "$*" >&2; exit 1; }

# asks only with a real terminal (curl | bash: stdin is the script, so read from /dev/tty). The environment's CI,
# read now: the loaded conf has its own CI key (the detected CI system, e.g. github-actions) that would hide it
RUN_IN_CI="${CI:-}"
can_ask() { [[ $YES -eq 0 && $DRY -eq 0 && -z "$RUN_IN_CI" ]] && { : < /dev/tty; } 2>/dev/null; }
# OpenSpec home: '.' (the project root, where a team that already uses OpenSpec keeps it) or '.ai-team'
# (default). The conf's OPENSPEC_HOME wins; without it, a root openspec/ means '.'
openspec_home_current() {
  local h=""
  [[ -f "$CONF" && $RECONFIGURE -eq 0 ]] && h="$(sed -nE "s/^OPENSPEC_HOME='(.*)'$/\1/p" "$CONF" | head -1)"
  if [[ -z "$h" ]]; then
    if [[ -d "$PROJ/openspec" && ! -d "$PROJ/.ai-team/openspec" ]]; then h=.; else h=.ai-team; fi
  fi
  printf '%s' "$h"
}
ask() { # question default → answer (empty = default)
  local a=""
  read -r -p "  $1${2:+ [$2]}: " a < /dev/tty || a=""
  printf '%s' "${a:-$2}"
}
hub_file() { printf '%s' "${HUB_FILE:-${XDG_CONFIG_HOME:-$HOME/.config}/ai-team/hub.json}"; }
# team and name in the hub: --hub-team wins; without it, asks only if a hub already exists
ask_hub() { # current_team current_name → sets HUB_TEAM and HUB_NAME
  HUB_TEAM="${HUB_TEAM_OPT:-$1}" HUB_NAME="$2"
  if [[ -z "$HUB_TEAM" && -f "$(hub_file)" ]] && can_ask; then
    log "hub at $(hub_file)"
    HUB_TEAM="$(ask 'team in the hub (enter to skip registering)' '')"
    [[ -n "$HUB_TEAM" ]] && HUB_NAME="$(ask 'project name' "$HUB_NAME")"
  fi
  return 0
}

# --render only regenerates the files derived from the conf
ASKED_SETTINGS=$DO_SETTINGS   # --no-settings, before --render turns the project settings off (test workers, step 5e)
[[ $RENDER_ONLY -eq 1 ]] && DO_OPENSPEC=0 DO_SETTINGS=0 DO_DASHBOARD=0

# ---------------------------------------------------------------------------
# 1. Find the source: cloned repo directory or tarball download
# ---------------------------------------------------------------------------
SRC=""
if [[ -n "${BASH_SOURCE[0]:-}" && -f "$(dirname "${BASH_SOURCE[0]}")/lib/detect.sh" ]]; then
  SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  log "using local source: $SRC"
else
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  URL="https://github.com/${REPO}/archive/refs/heads/${REF}.tar.gz"
  log "downloading ${REPO}@${REF}"
  curl -fsSL "$URL" | tar -xz -C "$TMP"
  SRC="$(find "$TMP" -maxdepth 1 -mindepth 1 -type d | head -1)"
fi

PROJ="$(cd "$TARGET" && pwd)"
DEST="$PROJ/.claude"
CONF="$DEST/ai-team.conf"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK" ${TMP:-}' EXIT

# ---------------------------------------------------------------------------
# 2. Copy with overwrite protection
# ---------------------------------------------------------------------------
rel() { local r="${1#"$DEST"/}"; printf '%s' "${r#"$PROJ"/}"; }   # path as shown in the log

copy_file() { # src dest
  local s="$1" d="$2"
  if [[ -e "$d" && $FORCE -eq 0 ]]; then
    if cmp -s "$s" "$d"; then ok "same    $(rel "$d")"; else warn "exists  $(rel "$d") (use --force to overwrite)"; fi
    return
  fi
  if [[ $DRY -eq 1 ]]; then echo "  + $(rel "$d")"; return; fi
  mkdir -p "$(dirname "$d")"
  cp "$s" "$d"
  ok "copied  $(rel "$d")"
}

# Code that is never edited by hand (the dashboard): a newer source replaces the installed copy without --force,
# so a project installed from an older clone gets the current dashboard on the next install.sh.
update_file() { # src dest
  local s="$1" d="$2"
  if [[ -e "$d" ]] && cmp -s "$s" "$d"; then ok "same    $(rel "$d")"; return; fi
  if [[ $DRY -eq 1 ]]; then echo "  $([[ -e "$d" ]] && echo '~' || echo '+') $(rel "$d")"; return; fi
  mkdir -p "$(dirname "$d")"
  local was="copied "; [[ -e "$d" ]] && was="updated"
  cp "$s" "$d"
  ok "$was $(rel "$d")"
}
update_tree() { # src_dir dest_dir
  local s="$1" d="$2"
  [[ -d "$s" ]] || return 0
  while IFS= read -r -d '' f; do
    update_file "$f" "$d/${f#$s/}"
  done < <(find "$s" -type f -print0)
}

# Generated files end with a marker holding the checksum of their content.
# If the existing file still matches its own marker, nobody edited it
# by hand and it can be updated without --force. Markdown files carry it as an
# HTML comment; YAML files as a # comment.
GEN_RE='^(<!--|#) ai-team:generated'
gen_sum() { sed -E "/$GEN_RE/d" "$1" | cksum | cut -d' ' -f1; }
gen_untouched() { # file → 0 if generated and untouched
  local last; last="$(tail -1 "$1")"
  [[ "$last" =~ $GEN_RE ]] || return 1
  [[ "$last" == *"cksum=$(gen_sum "$1") "* ]]
}
write_generated() { # rendered dest [html (default) | yaml]
  local s="$1" d="$2" open='<!--' close=' -->'
  [[ "${3:-html}" == yaml ]] && open='#' close=''
  printf '\n' >> "$s"   # the blank line is part of the checksum (gen_sum only strips the marker)
  printf '%s ai-team:generated cksum=%s — edit .claude/ai-team.conf and run install.sh --render%s\n' "$open" "$(cksum < "$s" | cut -d' ' -f1)" "$close" >> "$s"
  if [[ -e "$d" && $FORCE -eq 0 ]]; then
    if cmp -s "$s" "$d"; then ok "same    $(rel "$d")"; return; fi
    if ! gen_untouched "$d"; then warn "exists  $(rel "$d") (hand-edited; use --force to overwrite)"; return; fi
    if [[ $DRY -eq 1 ]]; then echo "  ~ $(rel "$d")"; return; fi
    cp "$s" "$d"; ok "updated $(rel "$d")"; return
  fi
  copy_file "$s" "$d"
}
# A part of a skill that serves one kind of round (the integration, a finding fix, a resumed change): its own file
# next to SKILL.md, rendered and marked the same way, which the agent reads when that round comes. It is not part
# of what the agent always loads.
render_aside() { # skill file
  bash "$SRC/lib/render.sh" "$SRC/templates/skills/$1/$2" > "$WORK/$1-$2" || die "failed to render $1/$2"
  write_generated "$WORK/$1-$2" "$DEST/skills/$1/$2"
}

# Stack skills: rules of a stack (contracts, broker, database, framework, tests, security), rendered into
# .claude/skills/<name>/SKILL.md only for the projects whose stack asks for them. No agent preloads them
# (they are not in any skills: field): project-context.md lists the installed ones and each agent reads the
# file a task touches. STACK_SKILLS in the conf: auto (picked from the stack lines), a list of names, or none.
STACK_SKILL_NAMES="api-contract event-contract kafka postgresql java-spring-boot testing-java nestjs react-nextjs testing-typescript security-checks"
stack_skills_auto() { # → the names the detected stack asks for
  local st out=""
  st="$(printf '%s | %s' "${BACKEND_STACK:-}" "${FRONTEND_STACK:-}" | tr '[:upper:]' '[:lower:]')"
  [[ "${HAS_BACKEND:-0}" == 1 && -n "${BACKEND_FRAMEWORK:-}" ]] && out="$out api-contract"
  case "$st" in *kafka*|*rabbitmq*) out="$out event-contract" ;; esac
  case "$st" in *kafka*) out="$out kafka" ;; esac
  case "$st" in *postgresql*) out="$out postgresql" ;; esac
  case "$st" in *"spring boot"*) out="$out java-spring-boot" ;; esac
  case " ${BACKEND_LANG:-} " in *" java "*|*" kotlin "*) out="$out testing-java" ;; esac
  case "$st" in *nestjs*) out="$out nestjs" ;; esac
  case "$st" in *react*|*next.js*) out="$out react-nextjs" ;; esac
  case " ${BACKEND_LANG:-} ${FRONTEND_LANG:-} " in *" typescript "*|*" javascript "*) out="$out testing-typescript" ;; esac
  [[ -n "${BACKEND_FRAMEWORK:-}${FRONTEND_FRAMEWORK:-}" ]] && out="$out security-checks"
  printf '%s' "${out# }"
}
stack_skills_select() { # sets STACK_SKILLS_ON (the list) and SKILL_<NAME>=1 for each chosen skill, for the templates
  local sks="" sk k
  case "${STACK_SKILLS:-auto}" in
    auto) sks="$(stack_skills_auto)" ;;
    none) ;;
    *) for sk in $STACK_SKILLS; do
         case " $STACK_SKILL_NAMES " in
           *" $sk "*) sks="${sks:+$sks }$sk" ;;
           *) warn "STACK_SKILLS: no stack skill named '$sk' (there are: $STACK_SKILL_NAMES)" ;;
         esac
       done ;;
  esac
  setvar STACK_SKILLS_ON "$sks"
  # a signal for the react-nextjs template (not a skill): the stack has Next.js
  case "$(printf '%s %s' "${BACKEND_STACK:-}" "${FRONTEND_STACK:-}" | tr '[:upper:]' '[:lower:]')" in
    *next.js*) setvar STACK_HAS_NEXTJS 1 ;; *) setvar STACK_HAS_NEXTJS "" ;;
  esac
  for sk in $STACK_SKILL_NAMES; do
    k="SKILL_$(printf '%s' "$sk" | tr 'a-z-' 'A-Z_')"
    case " $sks " in *" $sk "*) setvar "$k" 1 ;; *) setvar "$k" "" ;; esac
  done
}
remove_stale_skill() { # a stack skill no longer chosen: the generated file goes, a hand-edited one stays
  local f="$1"
  [[ -f "$f" ]] || return 0
  if ! gen_untouched "$f"; then warn "kept    $(rel "$f") (hand-edited; STACK_SKILLS no longer selects it)"; return 0; fi
  if [[ $DRY -eq 1 ]]; then echo "  - $(rel "$f")"; return 0; fi
  rm -f "$f"; rmdir "$(dirname "$f")" 2>/dev/null || true
  ok "removed $(rel "$f") (no longer selected)"
}

# /team, /onboarding and /dream are copied as they are (not rendered) but carry the generated marker, so an untouched copy
# follows the source and an edited one is kept. A copy from before the marker counts as untouched when it matches
# one of the versions ai-team published (cksum of each; append the new one whenever the skill changes: a test checks)
SKILL_SUMS_TEAM="1986819429 2227661489 2605666258 3733267010 1139897189"
SKILL_SUMS_DREAM="871427653"
SKILL_SUMS_ONBOARDING="1013784883 2324980323 2503801984 2685045295 2937869908 738286294 2040546450 912663733 417783139"
install_copied_skill() { # team | onboarding | dream
  local n="$1" d="$DEST/skills/$1/SKILL.md" sums force="$FORCE"
  case "$n" in team) sums="$SKILL_SUMS_TEAM" ;; onboarding) sums="$SKILL_SUMS_ONBOARDING" ;; dream) sums="$SKILL_SUMS_DREAM" ;; *) die "unknown copied skill: $n" ;; esac
  cp "$SRC/templates/skills/$n/SKILL.md" "$WORK/skill-$n.md"
  if [[ -f "$d" ]] && ! grep -qE "$GEN_RE" "$d" && [[ " $sums " == *" $(cksum < "$d" | cut -d' ' -f1) "* ]]; then
    FORCE=1   # a published version, never edited: replaced
  fi
  write_generated "$WORK/skill-$n.md" "$d"
  FORCE="$force"
}

# wt.sh is copied as it is (a marker would break bash): an untouched copy follows the source, like the skills above, and
# an edited one is kept. cksum of each published version; append the new one whenever it changes (a test checks)
WT_SUMS="1449288390 3020975498 3253732371 1850125062 728392449 2874326514 3338432580 178797841 3919829813 2810517309 2367094835 540682783 304869524"
wt_published() { [[ " $WT_SUMS " == *" $(cksum < "$1" | cut -d' ' -f1) "* ]]; }
install_wt() {
  local s="$SRC/templates/skills/worktree/wt.sh" d="$DEST/skills/worktree/wt.sh"
  if [[ -f "$d" ]] && wt_published "$d"; then update_file "$s" "$d"; else copy_file "$s" "$d"; fi
  [[ $DRY -eq 1 ]] || chmod +x "$d"
}

# shellcheck source=lib/migrate.sh
. "$SRC/lib/migrate.sh"
# shellcheck source=lib/workers.sh
. "$SRC/lib/workers.sh"

# files earlier versions put in .claude/ai-team/dashboard/ that no source has any more (pages replaced by tabs of the
# main page; the cycle block): install.sh removes them, --check lists them
OBSOLETE_DASHBOARD=(team.html equipe.html notificacoes.html notifications.html cycle-default.html cycle.html)
obsolete_dashboard() { local f; for f in "${OBSOLETE_DASHBOARD[@]}"; do [[ -f "$DEST/ai-team/dashboard/$f" ]] && printf '%s\n' "$f"; done; return 0; }

# --check: what this source would change, without changing it
check_install() {
  local behind=0 f n=0 edited=() src_v inst_v conf_v old
  src_v="$(sed -nE "s/^export const VERSION = '([^']+)';/\1/p" "$SRC/dashboard/version.mjs")"
  [[ -d "$DEST/dashboard" || -f "$DEST/ai-team/events.jsonl" ]] && { warn "layout: .claude/dashboard/ or per-machine files in .claude/ai-team/ (install.sh moves them to .claude/ai-team/{dashboard,local}/)"; behind=1; }
  if [[ -f "$DEST/ai-team/dashboard/version.mjs" ]]; then
    inst_v="$(sed -nE "s/^export const VERSION = '([^']+)';/\1/p" "$DEST/ai-team/dashboard/version.mjs")"
    while IFS= read -r -d '' f; do cmp -s "$f" "$DEST/ai-team/dashboard/${f#$SRC/dashboard/}" || n=$((n + 1)); done < <(find "$SRC/dashboard" -type f -print0)
    if [[ $n -gt 0 ]]; then warn "dashboard: installed $inst_v, source $src_v; $n file(s) differ (install.sh updates them)"; behind=1
    else ok "dashboard $inst_v: same as the source"; fi
    old="$(obsolete_dashboard | tr '\n' ' ')"
    [[ -n "$old" ]] && { warn "dashboard: obsolete files (install.sh removes them): $old"; behind=1; }
  else log "dashboard: not installed"; fi
  if [[ -f "$CONF" ]]; then
    conf_v="$(conf_version "$CONF")"
    if [[ "$conf_v" -lt "$AI_TEAM_CONF_VERSION_CURRENT" ]]; then warn "conf: v$conf_v, current v$AI_TEAM_CONF_VERSION_CURRENT (install.sh --render migrates it):"; migrate_conf "$CONF" --dry-run | sed 1d >&2; behind=1
    elif [[ "$conf_v" -gt "$AI_TEAM_CONF_VERSION_CURRENT" ]]; then warn "conf: v$conf_v is newer than this source (v$AI_TEAM_CONF_VERSION_CURRENT): update the clone or use --ref"; behind=1
    else ok "conf v$conf_v: current"; fi
  else log "conf: not installed"; fi
  f="$DEST/skills/worktree/wt.sh"
  if [[ -f "$f" ]] && ! cmp -s "$SRC/templates/skills/worktree/wt.sh" "$f"; then
    if wt_published "$f"; then warn "skills/worktree/wt.sh: an older version (install.sh or --render updates it)"; behind=1
    else edited+=("$(rel "$f")"); fi
  fi
  for f in "$DEST"/agents/*.md "$DEST"/project-context.md "$DEST"/skills/*/*.md "$PROJ/$(openspec_home_current)"/openspec/config.yaml; do
    [[ -f "$f" ]] || continue
    grep -qE "$GEN_RE" "$f" || continue   # generated at some point (the marker may no longer be the last line)
    gen_untouched "$f" || edited+=("$(rel "$f")")
  done
  if [[ ${#edited[@]} -gt 0 ]]; then log "hand-edited generated files (kept by --render; --force overwrites): ${edited[*]}"; else ok "generated files: none hand-edited"; fi
  [[ $behind -eq 0 ]] && ok "up to date with this source" || log "something is behind: run install.sh (or --render for the conf and the agents only)"
  return $behind
}
if [[ $CHECK -eq 1 ]]; then check_install; exit $?; fi

wanted_agent() { # name → 0 if it should be installed
  [[ -z "$AGENTS" ]] && return 0
  case ",${AGENTS// /}," in *",$1,"*) return 0 ;; esac
  return 1
}

# ---------------------------------------------------------------------------
# 3. Agents
# ---------------------------------------------------------------------------
setvar() { printf -v "$1" '%s' "$2"; export "${1?}"; }

write_conf() { # writes $CONF from the variables exported in CONF_KEYS
  local out="$1" k v
  {
    echo "# ai-team — project configuration (generated by install.sh on $(date +%Y-%m-%d))"
    echo "#"
    echo "# Shell format: KEY='value'. Fix what the detector got wrong or missed and run"
    echo "#   install.sh --render         to regenerate the agents and project-context.md"
    echo "#   install.sh --reconfigure    to detect everything again (loses these edits)"
    echo "# Lists are space-separated. Empty = not detected / does not apply."
    echo "# OUTPUT_LANGUAGE: language the agents write in (replies and change artifacts), e.g. en, pt-BR."
    echo "# GIT_NO_PUSH=1: the agents never push (the developer pushes), e.g. when the remote working"
    echo "#   branch is protected or a push deploys; *_PROTECTED_BRANCH is the branch that takes no commits."
    echo
    for k in $CONF_KEYS; do
      v="${!k:-}"
      printf "%s='%s'\n" "$k" "${v//\'/\'\\\'\'}"
    done
  } > "$out"
}

# a conf from before the worker limit: says how to add it to a Jest/Vitest command, never changes the command
suggest_worker_limit() {
  local P v cur det base alt sug asked=0
  for P in BACKEND FRONTEND; do
    v="${P}_TEST_RUNNER"; [[ "${!v:-}" == *Jest* || "${!v:-}" == *Vitest* ]] || continue
    v="${P}_CMD_TEST"; cur="${!v:-}"
    case "$cur" in ''|*AI_TEAM_MAX_WORKERS*|*axWorkers*|*unInBand*|*" -i"|*" -i "*|*" -w "*|*" -w="*|*VITEST_MAX_*) continue ;; esac
    if [[ $asked -eq 0 ]]; then bash "$SRC/lib/detect.sh" "$PROJ" > "$WORK/now.conf" 2>/dev/null || return 0; asked=1; fi
    det="$(sed -nE "s/^${v}='(.*)'$/\1/p" "$WORK/now.conf" | head -1)"
    [[ "$det" == *AI_TEAM_MAX_WORKERS* ]] || continue
    base="${det%%--maxWorkers=*}"; base="${base% }"; base="${base% --}"
    alt="$base"; [[ "$base" == "pnpm run "* ]] && alt="pnpm ${base#pnpm run }"
    if [[ "$cur" == *"$base" ]]; then sug="${cur:0:$((${#cur} - ${#base}))}$det"
    elif [[ "$cur" == *"$alt" ]]; then sug="${cur:0:$((${#cur} - ${#alt}))}$det"
    elif [[ "$cur" == *"npx jest" || "$cur" == *"npx vitest run" ]]; then sug="$cur $AI_TEAM_WORKERS_FLAG"
    else continue; fi
    log "$v starts about one test worker per core. To limit it to what each machine can take (this one: $(machine_max_workers)):"
    echo "    install.sh --render --set '$v=${sug//\'/\'\\\'\'}'" >&2
  done
  return 0
}

install_generic() {
  local detected="$WORK/detected.conf"

  # --- 3a. load or detect --------------------------------------------------
  if [[ $DETECT_ONLY -eq 1 ]]; then
    bash "$SRC/lib/detect.sh" "$PROJ"
    exit 0
  fi

  if [[ -f "$CONF" && $RECONFIGURE -eq 0 ]]; then
    log "using $CONF (use --reconfigure to detect again)"
    # an older conf is brought to the current version first (lib/migrate.sh), so no key the templates need is missing
    # shellcheck disable=SC2046  # without --dry-run, the substitution vanishes on purpose
    migrate_conf "$CONF" $([[ $DRY -eq 1 ]] && echo --dry-run) >&2
    set -a; . "$CONF"; set +a
    CONF_KEYS="$(grep -oE '^[A-Z][A-Z0-9_]*=' "$CONF" | tr -d = | tr '\n' ' ')"
    CONF_CHANGED=0
  else
    [[ $RENDER_ONLY -eq 1 ]] && die "--render needs an existing $CONF"
    log "reading the project at $PROJ"
    bash "$SRC/lib/detect.sh" "$PROJ" > "$detected"
    set -a; . "$detected"; set +a
    CONF_KEYS="$(grep -oE '^[A-Z][A-Z0-9_]*=' "$detected" | tr -d = | tr '\n' ' ')"
    CONF_CHANGED=1
    [[ -f "$CONF" ]] && warn "existing ai-team.conf will be replaced (--reconfigure)"
  fi
  # manual keys the detector does not fill
  for k in TEST_PERSONAS HUB_TEAM; do
    case " $CONF_KEYS " in *" $k "*) ;; *) CONF_KEYS="$CONF_KEYS $k"; setvar "$k" "${!k:-}" ;; esac
  done
  # output language: en unless the conf says otherwise (an OUTPUT_LANGUAGE from the environment
  # is ignored); a conf without the key gets it written
  case " $CONF_KEYS " in *" OUTPUT_LANGUAGE "*) ;; *) setvar OUTPUT_LANGUAGE en; CONF_KEYS="OUTPUT_LANGUAGE $CONF_KEYS"; CONF_CHANGED=1 ;; esac
  [[ -n "${OUTPUT_LANGUAGE:-}" ]] || setvar OUTPUT_LANGUAGE en
  setvar AI_TEAM_PROFILE "generic"
  case " $CONF_KEYS " in *" AI_TEAM_PROFILE "*) ;; *) CONF_KEYS="AI_TEAM_PROFILE $CONF_KEYS" ;; esac

  # --- 3b. --set K=V ---------------------------------------------------------
  local s k v
  for s in "${SETS[@]+"${SETS[@]}"}"; do
    k="${s%%=*}"; v="${s#*=}"
    [[ "$k" =~ ^[A-Z][A-Z0-9_]*$ ]] || die "invalid --set: $s (use KEY=value)"
    setvar "$k" "$v"
    case " $CONF_KEYS " in *" $k "*) ;; *) CONF_KEYS="$CONF_KEYS $k" ;; esac
    CONF_CHANGED=1
  done

  [[ -f "$CONF" && $RECONFIGURE -eq 0 ]] && suggest_worker_limit

  # --- 3b'. hub: team and project name ------------------------------------
  ask_hub "${HUB_TEAM:-}" "${PROJECT_NAME:-}"
  for k in HUB_TEAM PROJECT_NAME; do
    v="$([[ $k == HUB_TEAM ]] && printf '%s' "$HUB_TEAM" || printf '%s' "$HUB_NAME")"
    [[ "$v" == "${!k:-}" ]] && continue
    setvar "$k" "$v"; CONF_CHANGED=1
    case " $CONF_KEYS " in *" $k "*) ;; *) CONF_KEYS="$CONF_KEYS $k" ;; esac
  done

  # the installer's (or the user's) openspec init beats an old conf
  # OpenSpec home, decided before openspec init (openspec_home_decide): always in the conf
  [[ "${OPENSPEC_HOME:-}" == "$OS_HOME" ]] || { setvar OPENSPEC_HOME "$OS_HOME"; CONF_CHANGED=1; }
  case " $CONF_KEYS " in *" OPENSPEC_HOME "*) ;; *) CONF_KEYS="$CONF_KEYS OPENSPEC_HOME" ;; esac
  if [[ -d "$PROJ/$OS_HOME/openspec" && "${HAS_OPENSPEC:-0}" != 1 ]]; then
    setvar HAS_OPENSPEC 1; CONF_CHANGED=1
    case " $CONF_KEYS " in *" HAS_OPENSPEC "*) ;; *) CONF_KEYS="$CONF_KEYS HAS_OPENSPEC" ;; esac
  fi

  # --- 3c. derived (not written to the conf) --------------------------------
  local P c gate
  for P in BACKEND FRONTEND; do
    gate=""
    for c in "${P}_CMD_LINT" "${P}_CMD_FORMAT" "${P}_CMD_TYPECHECK" "${P}_CMD_TEST" "${P}_CMD_BUILD"; do
      [[ -n "${!c:-}" ]] && gate="${gate:+$gate; }${!c}"
    done
    setvar "${P}_GATE" "$gate"
  done
  local team="spec-writer provisioner"
  [[ "${HAS_BACKEND:-0}" == "1" ]] && team="$team builder"
  [[ "${HAS_FRONTEND:-0}" == "1" ]] && team="$team integrator"
  team="$team reviewer validator"
  setvar TEAM_AGENTS "$team"
  # where the agents find OpenSpec: OPENSPEC_DIR in paths, OPENSPEC_IN_AITEAM for the "run it from .ai-team/" rule
  setvar OPENSPEC_DIR "$OS_REL"
  setvar OPENSPEC_IN_AITEAM "$([[ "$OS_HOME" == .ai-team ]] && echo 1 || echo 0)"
  setvar TEAM_AGENTS_CSV "${team// /, }"
  case " $CONF_KEYS " in *" STACK_SKILLS "*) ;; *) setvar STACK_SKILLS auto; CONF_KEYS="$CONF_KEYS STACK_SKILLS"; CONF_CHANGED=1 ;; esac
  stack_skills_select

  # --- 3d. summary -----------------------------------------------------------
  echo
  log "project: ${PROJECT_NAME:-?} (${LAYOUT:-?})"
  [[ "${HAS_BACKEND:-0}" == "1" ]]  && echo "    backend   ${BACKEND_DIR}/  ${BACKEND_STACK}  · branch ${BACKEND_BRANCH}${BACKEND_PROTECTED_BRANCH:+ (protected: $BACKEND_PROTECTED_BRANCH)}"
  [[ "${HAS_FRONTEND:-0}" == "1" && "${SAME_DIR:-0}" != "1" ]] && echo "    frontend  ${FRONTEND_DIR}/  ${FRONTEND_STACK}  · branch ${FRONTEND_BRANCH}${FRONTEND_PROTECTED_BRANCH:+ (protected: $FRONTEND_PROTECTED_BRANCH)}"
  [[ "${HAS_BACKEND:-0}" == "1" ]]  && echo "    gate back  ${BACKEND_GATE:-(no command detected)}"
  [[ "${HAS_FRONTEND:-0}" == "1" && "${SAME_DIR:-0}" != "1" ]] && echo "    gate front ${FRONTEND_GATE:-(no command detected)}"
  echo "    docs      ${DOCS_CONTEXT:-}${DOCS_STANDARDS:+ $DOCS_STANDARDS}${BACKEND_DOCS_STANDARDS:+ $BACKEND_DIR/$BACKEND_DOCS_STANDARDS}${DOCS_ENV:+ $DOCS_ENV}${DOCS_ARCH:+ $DOCS_ARCH}"
  echo "    openspec  $([[ "${HAS_OPENSPEC:-0}" == 1 ]] && echo "$OS_REL/ present" || echo 'not initialized')"
  echo "    language  ${OUTPUT_LANGUAGE}"
  [[ -n "${STACK_SKILLS_ON:-}" ]] && echo "    skills    ${STACK_SKILLS_ON}"
  [[ -n "${HUB_TEAM:-}" ]] && echo "    hub       team ${HUB_TEAM} ($(hub_file))"
  [[ "${HAS_BACKEND:-0}" != "1" && "${HAS_FRONTEND:-0}" != "1" ]] && warn "no recognized package; agents come out without stack/commands (fill in the conf)"
  echo

  # --- 3e. write conf --------------------------------------------------------
  if [[ $CONF_CHANGED -eq 1 ]]; then
    write_conf "$WORK/ai-team.conf"
    if [[ $DRY -eq 1 ]]; then echo "  + ai-team.conf"; else
      mkdir -p "$DEST"; cp "$WORK/ai-team.conf" "$CONF"; ok "wrote ai-team.conf"
    fi
  fi

  # --- 3f. project-context.md (generated part + preserved notes) --------------
  # the notes marker was <!-- ai-team:notas --> before the English version: both are
  # recognized, and the merge writes the current one
  local ctx="$DEST/project-context.md" new="$WORK/project-context.md" marker='<!-- ai-team:notes -->'
  local notes_re='<!-- ai-team:not(es|as) -->'
  bash "$SRC/lib/render.sh" "$SRC/templates/project-context.md" > "$new" || die "failed to render project-context.md"
  if [[ -f "$ctx" ]] && grep -qE "$notes_re" "$ctx"; then
    { sed -E "/$notes_re/,\$d" "$new"; printf '%s\n' "$marker"; sed -En "/$notes_re/,\$p" "$ctx" | sed 1d; } > "$new.merged"
    mv "$new.merged" "$new"
    if cmp -s "$new" "$ctx"; then ok "same    project-context.md"
    elif [[ $DRY -eq 1 ]]; then echo "  ~ project-context.md (generated part updated; notes preserved)"
    else cp "$new" "$ctx"; ok "updated project-context.md (notes preserved)"; fi
  else
    copy_file "$new" "$ctx"
  fi

  # --- 3f'. openspec/config.yaml: schema and the spec-writer's artifact rules ---
  # replaces the stock file openspec init writes; a hand-edited one is kept (as the agents)
  local osc="$PROJ/$OS_REL/config.yaml" force="$FORCE"
  if [[ -d "$PROJ/$OS_REL" && ( $DO_OPENSPEC -eq 1 || $RENDER_ONLY -eq 1 ) && $DO_AGENTS -eq 1 ]] && wanted_agent spec-writer; then
    setvar OPENSPEC_SCHEMA spec-driven
    [[ -f "$PROJ/$OS_REL/schemas/lite/schema.yaml" ]] && setvar OPENSPEC_SCHEMA lite
    bash "$SRC/lib/render.sh" "$SRC/templates/openspec/config.yaml" > "$WORK/openspec-config.yaml" || die "failed to render openspec/config.yaml"
    [[ -f "$osc" && "$(grep -vE '^[[:space:]]*(#|$)' "$osc")" == "schema: spec-driven" ]] && FORCE=1
    write_generated "$WORK/openspec-config.yaml" "$osc" yaml
    FORCE="$force"
  fi

  # --- 3g. rendered agents ------------------------------------------------
  [[ $DO_AGENTS -eq 1 ]] || return 0
  log "agents (generic profile)"
  local t name
  for t in "$SRC"/templates/agents/*.md; do
    name="$(basename "$t" .md)"
    case " $team orchestrator " in *" $name "*) ;; *) continue ;; esac
    wanted_agent "$name" || continue
    bash "$SRC/lib/render.sh" "$t" > "$WORK/$name.md" || die "failed to render $name"
    write_generated "$WORK/$name.md" "$DEST/agents/$name.md"
  done
  # what the orchestrator reads only when a change is resumed
  if wanted_agent orchestrator; then render_aside team resume.md; fi
  if [[ -n "$AGENTS" ]]; then
    IFS=',' read -ra LIST <<< "$AGENTS"
    for a in "${LIST[@]}"; do a="${a// /}"; [[ -f "$SRC/templates/agents/$a.md" ]] || warn "agent not found: $a"; done
  fi

  # --- 3h. agent skills (rendered; loaded through the agent's skills: field) ---
  local committers=0 sk
  for name in provisioner builder integrator; do
    case " $team " in *" $name "*) wanted_agent "$name" && committers=1 ;; esac
  done
  if [[ $committers -eq 1 ]]; then
    for sk in gate-and-commit worktree; do
      log "skill $sk"
      bash "$SRC/lib/render.sh" "$SRC/templates/skills/$sk/SKILL.md" > "$WORK/$sk.md" || die "failed to render $sk"
      write_generated "$WORK/$sk.md" "$DEST/skills/$sk/SKILL.md"
    done
    # what a dev reads only in a finding fix and only when integrating
    render_aside gate-and-commit findings.md
    render_aside worktree integrate.md
    # the script skips the render (the generated marker would break bash); it reads the conf at run time
    install_wt
  fi

  # --- 3i. stack skills (rendered; read on demand, never preloaded) ------------
  [[ -n "${STACK_SKILLS_ON:-}" ]] && log "stack skills: $STACK_SKILLS_ON"
  for sk in $STACK_SKILL_NAMES; do
    case " ${STACK_SKILLS_ON:-} " in
      *" $sk "*)
        bash "$SRC/lib/render.sh" "$SRC/templates/skills/$sk/SKILL.md" > "$WORK/$sk.md" || die "failed to render $sk"
        write_generated "$WORK/$sk.md" "$DEST/skills/$sk/SKILL.md" ;;
      *) remove_stale_skill "$DEST/skills/$sk/SKILL.md" ;;
    esac
  done
}

install_profile() { # profile with ready-made files, copied without rendering
  local pdir="$SRC/profiles/$PROFILE/agents"
  [[ -d "$pdir" ]] || die "profile not found: $PROFILE (look under profiles/)"
  [[ $DETECT_ONLY -eq 1 || $RENDER_ONLY -eq 1 || $RECONFIGURE -eq 1 || ${#SETS[@]} -gt 0 ]] && \
    warn "--detect-only/--render/--reconfigure/--set only apply to the generic profile; ignored"
  [[ $DO_AGENTS -eq 1 ]] || return 0
  log "agents ($PROFILE profile)"
  local f name
  for f in "$pdir"/*.md; do
    name="$(basename "$f" .md)"
    wanted_agent "$name" || continue
    copy_file "$f" "$DEST/agents/$name.md"
  done
  if [[ -n "$AGENTS" ]]; then
    IFS=',' read -ra LIST <<< "$AGENTS"
    for a in "${LIST[@]}"; do a="${a// /}"; [[ -f "$pdir/$a.md" ]] || warn "agent not found: $a"; done
  fi
}

log "target: $DEST"
# ---------------------------------------------------------------------------
# OpenSpec — the openspec-* skills and /opsx:* commands come from the CLI itself
# (runs before the agents: the openspec/ created here turns HAS_OPENSPEC on in the conf)
# ---------------------------------------------------------------------------
OPENSPEC_TESTED="1.14.1"   # version whose skill and /opsx:* names the agents cite
OPENSPEC_PKG="@fission-ai/openspec@$OPENSPEC_TESTED"
OPENSPEC_MISSING=0
# the CLI is an ai-team dependency (the openspec-* skills call openspec at every step):
# if missing, installs the tested version in the active Node's global npm; if present, leaves it alone
openspec_cli() {
  command -v openspec >/dev/null 2>&1 && return 0
  if ! command -v npm >/dev/null 2>&1; then
    warn "CLI 'openspec' not found and no 'npm' to install it: install Node 18+ and run npm i -g $OPENSPEC_PKG"
    return 1
  fi
  log "CLI 'openspec' not found: npm i -g $OPENSPEC_PKG"
  if [[ $DRY -eq 1 ]]; then echo "  + npm i -g $OPENSPEC_PKG"; return 1; fi
  if npm i -g "$OPENSPEC_PKG" > "$WORK/npm.log" 2>&1 && hash -r && command -v openspec >/dev/null 2>&1; then
    ok "openspec $OPENSPEC_TESTED installed ($(command -v openspec))"; return 0
  fi
  tail -5 "$WORK/npm.log" >&2
  warn "could not install the 'openspec' CLI: run npm i -g $OPENSPEC_PKG (with the Node you use) and install.sh again"
  return 1
}
openspec_init() {
  [[ $DO_OPENSPEC -eq 1 && $DETECT_ONLY -eq 0 ]] || return 0
  if ! openspec_cli; then
    [[ $DRY -eq 1 ]] && { echo "  + openspec init --tools claude"; return 0; }
    OPENSPEC_MISSING=1; return 0
  fi
  local v; v="$(openspec --version 2>/dev/null || true)"
  [[ "$v" == "$OPENSPEC_TESTED" ]] || warn "openspec ${v:-?} installed; the agents were tested with $OPENSPEC_TESTED (check whether the openspec-* skills and /opsx:* commands were renamed)"
  log "openspec init (skills openspec-* e commands /opsx:*)"
  if [[ $DRY -eq 1 ]]; then echo "  + openspec init --tools claude"; return 0; fi
  # in the OpenSpec home: at the root for a team that keeps it there; in .ai-team/ otherwise, so the root
  # gets no openspec/ folder (the skills and commands the CLI writes next to it go to the project's .claude/,
  # with a note to run the CLI from .ai-team/)
  mkdir -p "$PROJ/$OS_HOME"
  openspec init --tools claude --no-animation "$([[ "$OS_HOME" == . ]] && echo "$PROJ" || echo "$PROJ/$OS_HOME")" > "$WORK/openspec.log" 2>&1 \
    || { cat "$WORK/openspec.log" >&2; die "openspec init failed"; }
  [[ "$OS_HOME" == .ai-team ]] && openspec_relocate
  ok "openspec init ($OS_REL)"
  openspec_lite
}
OPENSPEC_NOTE='> ai-team: this project keeps OpenSpec in `.ai-team/`. Run every `openspec` command from there (`cd .ai-team && openspec ...`): the CLI only finds its root from that folder, and the paths it prints (`openspec/changes/...`) are relative to `.ai-team/`.'
# moves .ai-team/.claude/{skills/openspec-*,commands/opsx} to $DEST, adding OPENSPEC_NOTE after
# each file's frontmatter; drops .ai-team/.claude
openspec_relocate() {
  local gen="$PROJ/.ai-team/.claude" d f
  [[ -d "$gen" ]] || return 0
  mkdir -p "$DEST/skills" "$DEST/commands"
  for d in "$gen"/skills/openspec-* "$gen"/commands/opsx; do
    [[ -d "$d" ]] || continue
    while IFS= read -r f; do
      awk -v note="$OPENSPEC_NOTE" 'NR==1 { fm = /^---[[:space:]]*$/; if (!fm) { print note; print "" } }
        { print } fm && NR>1 && !done && /^---[[:space:]]*$/ { print ""; print note; done=1 }' "$f" > "$f.tmp" && mv "$f.tmp" "$f"
    done < <(find "$d" -name '*.md')
    local to="$DEST/${d#"$gen"/}"
    rm -rf "$to"; mv "$d" "$to"
  done
  rm -rf "$gen"
}
# moves the root openspec/ to .ai-team/openspec (git mv when tracked, so the move shows up staged);
# returns 1 (nothing moved) when .ai-team/openspec already exists
openspec_move() {
  if [[ -e "$PROJ/.ai-team/openspec" ]]; then
    warn "both openspec/ and .ai-team/openspec/ exist: nothing moved; merge them by hand"; return 1
  fi
  if [[ $DRY -eq 1 ]]; then echo "  + move openspec/ → .ai-team/openspec/"; return 1; fi
  mkdir -p "$PROJ/.ai-team"
  if git -C "$PROJ" rev-parse --show-toplevel >/dev/null 2>&1 && [[ -n "$(git -C "$PROJ" ls-files -- openspec | head -1)" ]]; then
    git -C "$PROJ" mv openspec .ai-team/openspec || die "git mv openspec .ai-team/openspec failed"
    ok "moved   openspec/ → .ai-team/openspec/ (git mv: staged, commit it)"
  else
    mv "$PROJ/openspec" "$PROJ/.ai-team/openspec"
    ok "moved   openspec/ → .ai-team/openspec/"
  fi
}
# older layout (.claude/dashboard/ and the per-machine files right in .claude/ai-team/): the dashboard moves to
# .claude/ai-team/dashboard/ (versioned), the per-machine files to .claude/ai-team/local/ (ignored), the hook paths
# in settings.json follow, and the .gitignore line narrows to local/. Moves, so it works with --render too.
migrate_claude_layout() {
  [[ $DETECT_ONLY -eq 0 ]] || return 0
  local a="$DEST/ai-team" f moved=0
  if [[ -d "$a" ]]; then
    for f in "$a"/* "$a"/.[!.]*; do
      [[ -e "$f" ]] || continue
      case "$(basename "$f")" in dashboard|local) continue ;; esac
      moved=1; [[ $DRY -eq 1 ]] && continue
      mkdir -p "$a/local"; rm -rf "$a/local/$(basename "$f")"; mv "$f" "$a/local/"
    done
    [[ $moved -eq 1 ]] && { [[ $DRY -eq 1 ]] && echo "  + move .claude/ai-team/* → .claude/ai-team/local/" || ok "moved   .claude/ai-team/* → .claude/ai-team/local/ (per machine, out of git)"; }
  fi
  if [[ -d "$a/local/evidence" ]]; then   # the validator's evidence left .claude/ (protected: every write asks)
    if [[ $DRY -eq 1 ]]; then echo "  + move .claude/ai-team/local/evidence/ → .ai-team/local/evidence/"
    else
      mkdir -p "$PROJ/.ai-team/local/evidence"
      for f in "$a/local/evidence"/* "$a/local/evidence"/.[!.]*; do [[ -e "$f" ]] && { rm -rf "$PROJ/.ai-team/local/evidence/$(basename "$f")"; mv "$f" "$PROJ/.ai-team/local/evidence/"; }; done
      rmdir "$a/local/evidence" 2>/dev/null || true
      ok "moved   .claude/ai-team/local/evidence/ → .ai-team/local/evidence/ (per machine, out of git)"
    fi
  fi
  if [[ -d "$DEST/dashboard" ]]; then
    if [[ $DRY -eq 1 ]]; then echo "  + move .claude/dashboard/ → .claude/ai-team/dashboard/"
    else
      mkdir -p "$a"
      if [[ -e "$a/dashboard" ]]; then rm -rf "$DEST/dashboard"; else mv "$DEST/dashboard" "$a/dashboard"; fi
      ok "moved   .claude/dashboard/ → .claude/ai-team/dashboard/"
    fi
  fi
  for f in "$DEST/settings.json" "$DEST/settings.local.json"; do
    [[ -f "$f" ]] && grep -q '/\.claude/dashboard/' "$f" || continue
    if [[ $DRY -eq 1 ]]; then echo "  ~ hook paths in $(rel "$f")"; continue; fi
    sed -i.bak 's#/\.claude/dashboard/#/.claude/ai-team/dashboard/#g' "$f" && rm -f "$f.bak"
    ok "updated hook paths in $(rel "$f") (.claude/ai-team/dashboard/)"
  done
  if [[ -f "$PROJ/.gitignore" ]] && grep -qxE '\.claude/ai-team/?' "$PROJ/.gitignore"; then
    if [[ $DRY -eq 1 ]]; then echo "  ~ .gitignore: .claude/ai-team/ → .claude/ai-team/local/"
    else
      sed -i.bak -E 's#^\.claude/ai-team/?$#.claude/ai-team/local/#' "$PROJ/.gitignore" && rm -f "$PROJ/.gitignore.bak"
      ok "updated .gitignore: .claude/ai-team/ → .claude/ai-team/local/ (the dashboard is versioned)"
    fi
  fi
}
# sets OS_HOME ('.' or '.ai-team') and OS_REL (its openspec/ folder, relative to the project). Only these two
# homes: an openspec/ inside a package (its own repo, worktrees) is not used. A root openspec/ the conf does not
# account for yet is the team's: asked whether to keep or move it; with no terminal or --yes, it stays.
openspec_home_decide() {
  local s a move="$OPENSPEC_MOVE" nested
  for s in "${SETS[@]+"${SETS[@]}"}"; do
    [[ "$s" == OPENSPEC_HOME=* ]] && die "OPENSPEC_HOME says where the files are and is not set by hand: use --openspec-move to move a root openspec/ to .ai-team/"
  done
  OS_HOME="$(openspec_home_current)"
  case "$OS_HOME" in .|.ai-team) ;; *) die "OPENSPEC_HOME='$OS_HOME' in the conf: only '.' (project root) or '.ai-team' are supported" ;; esac
  if [[ $DETECT_ONLY -eq 0 && "$OS_HOME" == . && -d "$PROJ/openspec" ]]; then
    if [[ $move -eq 0 ]] && ! grep -qE "^OPENSPEC_HOME=" "$CONF" 2>/dev/null && can_ask; then
      log "this project already keeps OpenSpec at the root (openspec/)"
      a="$(ask "keep it at the root, or move it to .ai-team/ (git mv)? keep/move" keep)"
      [[ "$a" == move ]] && move=1
    fi
    [[ $move -eq 1 ]] && openspec_move && OS_HOME=.ai-team
  elif [[ $DETECT_ONLY -eq 0 && $move -eq 1 ]]; then
    log "--openspec-move: no openspec/ at the root, nothing to move"
  fi
  if [[ "$OS_HOME" == .ai-team && ! -d "$PROJ/.ai-team/openspec" ]]; then
    nested="$(find "$PROJ" -mindepth 2 -maxdepth 3 -type d -name openspec -not -path '*/node_modules/*' -not -path "$PROJ/.ai-team/*" -not -path "$PROJ/.claude/*" 2>/dev/null | head -3 | sed "s#^$PROJ/##" | tr '\n' ' ')"
    [[ -n "$nested" ]] && warn "openspec/ inside a package (${nested% }): ai-team only uses the project root or .ai-team/, so it keeps its own in .ai-team/openspec/"
  fi
  OS_REL="$([[ "$OS_HOME" == . ]] && echo openspec || echo .ai-team/openspec)"
}
# lite schema: spec-driven without design.md (the builder writes it during the build), so a
# change is planned in 3 artifacts. The fork is a snapshot of the installed CLI's schema; an
# existing one is kept. If it fails, openspec/config.yaml stays on spec-driven.
openspec_lite() {
  local dir="$PROJ/$OS_REL/schemas/lite"
  local y="$dir/schema.yaml"
  [[ -f "$y" ]] && { ok "same    $OS_REL/schemas/lite"; return 0; }
  if (cd "$PROJ/$OS_HOME" && openspec schema fork spec-driven lite) >> "$WORK/openspec.log" 2>&1 && [[ -f "$y" ]]; then
    awk '/^  - id: /{skip=($3=="design")} /^[a-z]/{skip=0}
         /^description: /{print "description: ai-team lite - proposal → specs → tasks (the builder writes design.md)"; next}
         !skip && $0!="      - design"' "$y" > "$WORK/lite.yaml" && cp "$WORK/lite.yaml" "$y"
    rm -f "$dir/templates/design.md"
    if (cd "$PROJ/$OS_HOME" && openspec schema validate lite) >> "$WORK/openspec.log" 2>&1; then
      ok "openspec schema lite (proposal → specs → tasks)"; return 0
    fi
  fi
  rm -rf "$dir"
  warn "could not create the OpenSpec lite schema: changes use spec-driven (with design.md); see openspec schema fork"
}
migrate_claude_layout
openspec_home_decide
openspec_init

if [[ "$PROFILE" == "generic" ]]; then install_generic; else ask_hub "" "$(basename "$PROJ")"; install_profile; fi
# /team: the current session becomes the orchestrator (reads .claude/agents/orchestrator.md); any profile.
# It is a skill (its body comes back after compaction) and hook.sh's SessionStart/UserPromptExpansion
# hooks restate the role after compacting.
TEAM_SKILL=0
if [[ $DO_AGENTS -eq 1 ]] && wanted_agent orchestrator; then
  TEAM_SKILL=1
  log "skill /team"
  install_copied_skill team
  # /onboarding: the team investigates the project and records the context the detector cannot see
  log "skill /onboarding"
  install_copied_skill onboarding
  # /dream: consolidates the lessons and the environment doc into a diff the owner approves
  log "skill /dream"
  install_copied_skill dream
fi
# grilling (the spec-writer loads it through skills:) and /grill-me, copied unchanged from
# mattpocock/skills (MIT); how each agent uses grilling is in the agent's own text.
if [[ $DO_AGENTS -eq 1 ]] && { wanted_agent spec-writer || wanted_agent orchestrator; }; then
  log "skills grilling and /grill-me"
  for sk in grilling grill-me; do
    copy_file "$SRC/templates/skills/$sk/SKILL.md" "$DEST/skills/$sk/SKILL.md"
    copy_file "$SRC/templates/skills/$sk/LICENSE" "$DEST/skills/$sk/LICENSE"
  done
fi

# ---------------------------------------------------------------------------
# 4. dashboard — same for every profile
# ---------------------------------------------------------------------------
# the dashboard is code, never hand-edited: always brought up to date; files no source has any more are removed
remove_obsolete_dashboard() { local f; while IFS= read -r f; do [[ -n "$f" ]] || continue; if [[ $DRY -eq 1 ]]; then echo "  - $(rel "$DEST/ai-team/dashboard/$f")"; else rm -f "$DEST/ai-team/dashboard/$f" && ok "removed $(rel "$DEST/ai-team/dashboard/$f") (obsolete)"; fi; done < <(obsolete_dashboard); }
[[ $DO_DASHBOARD -eq 1 ]] && { log "dashboard"; update_tree "$SRC/dashboard" "$DEST/ai-team/dashboard"; remove_obsolete_dashboard; [[ $DRY -eq 1 ]] || chmod +x "$DEST/ai-team/dashboard/hook.sh" "$DEST/ai-team/dashboard/task.sh" "$DEST/ai-team/dashboard/state.sh" 2>/dev/null || true; }
# without the dashboard, /team still needs hook.sh (reminder after compaction)
[[ $DO_DASHBOARD -eq 0 && $TEAM_SKILL -eq 1 && $RENDER_ONLY -eq 0 ]] && { update_file "$SRC/dashboard/hook.sh" "$DEST/ai-team/dashboard/hook.sh"; update_file "$SRC/dashboard/hook.mjs" "$DEST/ai-team/dashboard/hook.mjs"; update_file "$SRC/dashboard/guard.mjs" "$DEST/ai-team/dashboard/guard.mjs"; update_file "$SRC/dashboard/lessons.mjs" "$DEST/ai-team/dashboard/lessons.mjs"; update_file "$SRC/dashboard/conf.mjs" "$DEST/ai-team/dashboard/conf.mjs"; update_file "$SRC/dashboard/task.sh" "$DEST/ai-team/dashboard/task.sh"; update_file "$SRC/dashboard/state.sh" "$DEST/ai-team/dashboard/state.sh"; [[ $DRY -eq 1 ]] || chmod +x "$DEST/ai-team/dashboard/hook.sh" "$DEST/ai-team/dashboard/task.sh" "$DEST/ai-team/dashboard/state.sh" 2>/dev/null || true; }
# the lessons file (DOCS_LESSONS) as Claude Code rules in .claude/rules/ai-team-lessons*.md (dashboard/lessons.mjs);
# hook.mjs refreshes them on SubagentStart when the file changes, this keeps them in step with the conf (folders)
if [[ -n "${DOCS_LESSONS:-}" && $DO_AGENTS -eq 1 ]]; then
  if [[ $DRY -eq 1 ]]; then echo "  ~ .claude/rules/ai-team-lessons*.md (from $DOCS_LESSONS, when it has lessons)"
  elif command -v node >/dev/null 2>&1; then node "$SRC/dashboard/lessons.mjs" --project "$PROJ" --force >&2 || warn "lesson rules not written (dashboard/lessons.mjs)"
  fi
fi
# .claude/ai-team/local/ holds the hook log, pending decisions and answers (tool inputs included): never in git
if [[ ($DO_DASHBOARD -eq 1 || $TEAM_SKILL -eq 1) && $RENDER_ONLY -eq 0 && $DRY -eq 0 && -d "$PROJ/.git" ]]; then
  if [[ ! -f "$PROJ/.gitignore" ]] || ! grep -qxE '\.claude/ai-team/local/?' "$PROJ/.gitignore"; then
    printf '%s\n' '.claude/ai-team/local/' >> "$PROJ/.gitignore"; ok "added   .claude/ai-team/local/ to .gitignore"
  fi
  # the installer's backups of the conf and of settings.json: per machine
  for f in .claude/ai-team.conf.bak-ai-team .claude/settings.json.bak-ai-team; do
    grep -qxF "$f" "$PROJ/.gitignore" || { printf '%s\n' "$f" >> "$PROJ/.gitignore"; ok "added   $f to .gitignore"; }
  done
  # .ai-team/local/: the validator's evidence (screenshots, browser scripts) and the /dream staging, per machine
  if ! grep -qxE '\.ai-team/local/?' "$PROJ/.gitignore"; then
    printf '%s\n' '.ai-team/local/' >> "$PROJ/.gitignore"; ok "added   .ai-team/local/ to .gitignore"
  fi
fi
# the hooks run on node (hook.sh only hands off to hook.mjs): without node they record nothing
[[ ($DO_DASHBOARD -eq 1 || $TEAM_SKILL -eq 1) && $RENDER_ONLY -eq 0 ]] && ! command -v node >/dev/null 2>&1 && \
  warn "'node' not found: the ai-team hooks (dashboard, /team reminder after compacting) need Node 18+"

# ---------------------------------------------------------------------------
# 5. settings.json — only created when missing (never overwrites permissions)
#    With the dashboard, the new file already has the SubagentStart/Stop hooks that
#    mark each agent's start and end (optional; the dashboard works without them).
# ---------------------------------------------------------------------------
HOOK_CMD='\"$CLAUDE_PROJECT_DIR/.claude/ai-team/dashboard/hook.sh\"'   # quoted inside the JSON: a path with a space stays one argument
settings_json() { # only what was asked for: fixed agent (--default-agent), dashboard and /team hooks
  local agent="" hooks="" evs=() e list="" nl=$'\n'
  [[ -n "$DEFAULT_AGENT" ]] && agent="$(printf '  "agent": "%s"' "$DEFAULT_AGENT")"
  [[ $DO_DASHBOARD -eq 1 ]] && evs+=(SubagentStart SubagentStop StopFailure InstructionsLoaded)
  [[ $TEAM_SKILL -eq 1 ]] && evs+=(SessionStart UserPromptExpansion)
  for e in "${evs[@]+"${evs[@]}"}"; do
    list="${list:+$list,$nl}$(printf '    "%s": [{ "hooks": [{ "type": "command", "command": "%s" }] }]' "$e" "$HOOK_CMD")"
  done
  # decisions answered from the dashboard (dashboard/ask.mjs); timeout above ask.mjs's wait (86100 s, ~24 h, for a main-session call or in away mode; 280 s for a subagent's)
  # Stop: in away-from-computer mode it waits for the end-of-turn reply (ask.mjs, up to 86100 s)
  [[ $DO_DASHBOARD -eq 1 ]] && list="${list:+$list,$nl}$(printf '    "Stop": [{ "hooks": [{ "type": "command", "command": "%s", "timeout": 86400 }] }]' "$HOOK_CMD")"
  # SessionEnd: 1.5 s by default in Claude Code; 10 s leaves time for the phone notification
  [[ $DO_DASHBOARD -eq 1 ]] && list="${list:+$list,$nl}$(printf '    "SessionEnd": [{ "hooks": [{ "type": "command", "command": "%s", "timeout": 10 }] }]' "$HOOK_CMD")"
  [[ $DO_DASHBOARD -eq 1 ]] && list="${list:+$list,$nl}"'    "PermissionRequest": [{ "hooks": [{ "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/ai-team/dashboard/ask.mjs\"", "timeout": 86400 }] }]'
  # guard of the team's subagents (dashboard/guard.mjs): whenever hook.sh is installed
  [[ $DO_DASHBOARD -eq 1 || $TEAM_SKILL -eq 1 ]] && list="${list:+$list,$nl}$(printf '    "PreToolUse": [{ "matcher": "Bash|Edit|Write|MultiEdit|NotebookEdit", "hooks": [{ "type": "command", "command": "%s" }] }]' "$HOOK_CMD")"
  [[ -n "$list" ]] && hooks="$(printf '  "hooks": {\n%s\n  }' "$list")"
  local sep=""; [[ -n "$agent" && -n "$hooks" ]] && sep=$',\n'
  printf '{\n%s%s%s\n}\n' "$agent" "$sep" "$hooks"
}
settings_desc() {
  local d=()
  [[ -n "$DEFAULT_AGENT" ]] && d+=("fixed agent: $DEFAULT_AGENT")
  [[ $DO_DASHBOARD -eq 1 ]] && d+=("dashboard hooks")
  [[ $DO_DASHBOARD -eq 1 || $TEAM_SKILL -eq 1 ]] && d+=("agent guard")
  [[ $TEAM_SKILL -eq 1 ]] && d+=("/team hooks")
  local IFS=';'; echo "${d[*]+"${d[*]}"}" | sed 's/;/; /g'
}
if [[ $DO_SETTINGS -eq 1 ]]; then
  if [[ -f "$DEST/settings.json" ]]; then
    log "settings.json already exists: kept; only the missing ai-team hooks are added"
    fixed="$(sed -nE 's/.*"agent"[[:space:]]*:[[:space:]]*"([^"]*)".*/\1/p' "$DEST/settings.json" | head -1)"
    [[ -n "$fixed" && -z "$DEFAULT_AGENT" ]] && \
      warn "every session starts as '$fixed' (\"agent\" key in settings.json); to choose per session (/team or claude --agent $fixed), remove the key"
    [[ -n "$DEFAULT_AGENT" && "$fixed" != "$DEFAULT_AGENT" ]] && warn "to fix the agent, add \"agent\": \"$DEFAULT_AGENT\" to settings.json"
    # missing dashboard and /team hooks: added without touching the rest (dashboard/settings.mjs)
    hook_evs=""
    [[ $DO_DASHBOARD -eq 1 ]] && hook_evs="SubagentStart,SubagentStop,Stop,StopFailure,SessionEnd,PermissionRequest,InstructionsLoaded"
    [[ $DO_DASHBOARD -eq 1 || $TEAM_SKILL -eq 1 ]] && hook_evs="${hook_evs:+$hook_evs,}PreToolUse"
    [[ $TEAM_SKILL -eq 1 ]] && hook_evs="${hook_evs:+$hook_evs,}SessionStart,UserPromptExpansion"
    if [[ -n "$hook_evs" ]]; then
      if command -v node >/dev/null 2>&1; then
        # shellcheck disable=SC2046  # without --dry-run, the substitution vanishes on purpose
        node "$SRC/dashboard/settings.mjs" --file "$DEST/settings.json" --events "$hook_evs" $([[ $DRY -eq 1 ]] && echo --dry-run) >&2 \
          || warn "settings.json not updated; see the snippet to paste above"
      else
        warn "settings.json: 'node' not found; check the hooks $hook_evs (see .claude/ai-team/dashboard/hook.sh and ask.mjs)"
      fi
    fi
  elif [[ -z "$DEFAULT_AGENT" && $DO_DASHBOARD -eq 0 && $TEAM_SKILL -eq 0 ]]; then
    :   # nothing to write
  elif [[ $DRY -eq 1 ]]; then
    echo "  + settings.json ($(settings_desc))"
  else
    mkdir -p "$DEST"
    settings_json > "$DEST/settings.json"
    ok "settings.json ($(settings_desc))"
  fi
fi

# ---------------------------------------------------------------------------
# 5b. hub — registers (or updates) the project in the hub registry
# ---------------------------------------------------------------------------
if [[ -n "${HUB_TEAM:-}" ]]; then
  if [[ $DRY -eq 1 ]]; then echo "  + hub: ${HUB_TEAM}/${HUB_NAME:-$(basename "$PROJ")} in $(hub_file)"
  elif command -v node >/dev/null 2>&1; then
    node "$SRC/dashboard/hub.mjs" add "$PROJ" --team "$HUB_TEAM" ${HUB_NAME:+--name "$HUB_NAME"} --hub "$(hub_file)" >&2 \
      || warn "could not register in the hub ($(hub_file))"
  else
    warn "hub: 'node' not found; register later with: node dashboard/hub.mjs add \"$PROJ\" --team \"$HUB_TEAM\""
  fi
fi

# ---------------------------------------------------------------------------
# 5c. phone notifications — the config belongs to the machine (all projects), not the project
#     --ntfy-topic wins; without it and without a config, asks (enter skips, "new" generates a topic)
# ---------------------------------------------------------------------------
notify_file() { printf '%s' "${AI_TEAM_NOTIFY_FILE:-$HOME/.config/ai-team/notify.json}"; }
if [[ $DO_DASHBOARD -eq 1 && $RENDER_ONLY -eq 0 ]]; then
  ntfy_topic="${NTFY_TOPIC:-}" ntfy_asked=0
  if [[ -z "$ntfy_topic" && ! -f "$(notify_file)" ]] && can_ask && command -v node >/dev/null 2>&1; then
    log "phone notifications (ntfy app): not configured on this machine yet"
    ntfy_topic="$(ask 'ntfy topic (enter skips; "new" generates one)' '')"; ntfy_asked=1
  fi
  [[ "$ntfy_topic" == new ]] && ntfy_topic="-"
  if [[ -n "$ntfy_topic" ]]; then
    if [[ $DRY -eq 1 ]]; then echo "  + notifications: topic $ntfy_topic in $(notify_file)"
    elif command -v node >/dev/null 2>&1; then
      # shellcheck disable=SC2046
      node "$SRC/dashboard/notify.mjs" setup $([[ "$ntfy_topic" != - ]] && printf '%s' "$ntfy_topic") >&2 || warn "notifications not configured"
      if [[ $ntfy_asked -eq 1 && -f "$(notify_file)" && "$(ask 'send a test notification now? (y/N)' 'n')" =~ ^[yY] ]]; then
        node "$SRC/dashboard/notify.mjs" test >&2 || true
      fi
    else
      warn "notifications: 'node' not found; set them up later in the dashboard's Settings tab"
    fi
  elif [[ -f "$(notify_file)" ]]; then
    ok "phone notifications: configured on this machine ($(notify_file))"
  else
    echo "  phone notifications: install.sh --ntfy-topic <topic>, or the dashboard's Settings tab" >&2
  fi
fi

# ---------------------------------------------------------------------------
# 5d. status line and Code Mode — optional; asked once (skipped when already set), or --statusline / --code-mode
#     project status line: .claude/settings.json, script in .claude/ai-team/dashboard/ (versioned with the project)
#     global: the user's ~/.claude/settings.json, script copied to ~/.config/ai-team/ (this machine)
#     Code Mode: global only; Claude Code ignores CLAUDE_CODE_EXPERIMENTAL_CODE_MODE in project settings
# ---------------------------------------------------------------------------
user_settings() { printf '%s' "${AI_TEAM_USER_SETTINGS:-$HOME/.claude/settings.json}"; }
config_dir() { printf '%s' "${XDG_CONFIG_HOME:-$HOME/.config}/ai-team"; }
SL_PROJECT_CMD='bash "$CLAUDE_PROJECT_DIR/.claude/ai-team/dashboard/statusline.sh"'
settings_set() { # file what args... → settings.mjs with no hook (only statusLine / env)
  local f="$1" what="$2"; shift 2
  if [[ $DRY -eq 1 ]]; then echo "  + $what in $f"; return 0; fi
  if ! command -v node >/dev/null 2>&1; then warn "$what: 'node' not found; add it by hand to $f ($*)"; return 0; fi
  node "$SRC/dashboard/settings.mjs" --file "$f" --events '' "$@" >&2 || warn "$what: $f not updated (see the snippet above)"
}
if [[ $RENDER_ONLY -eq 0 ]]; then
  sl_where="$STATUSLINE_OPT" cm="$CODE_MODE_OPT"
  # the global script is code: brought up to date on every install once it is there
  if [[ -f "$(config_dir)/statusline.sh" && $DRY -eq 0 ]] && ! cmp -s "$SRC/dashboard/statusline.sh" "$(config_dir)/statusline.sh"; then
    cp "$SRC/dashboard/statusline.sh" "$(config_dir)/statusline.sh" && ok "updated $(config_dir)/statusline.sh"
  fi
  if [[ -z "$sl_where" ]] && ! grep -qs '"statusLine"' "$DEST/settings.json" "$DEST/settings.local.json" "$(user_settings)" && can_ask; then
    echo >&2
    log "status line: a line under the prompt, always visible, e.g."
    echo "    myapp · ⎇ feat/login (worktree) · Opus 5.5 medium · ctx 34% · cache 42m" >&2
    echo "    project, branch (and whether it is a worktree), model and effort, context used, minutes left on the" >&2
    echo "    prompt cache (past that, the next message rebuilds the whole context)" >&2
    echo "    project: .claude/settings.json, for everyone who works here (it wins over a personal one in this project)" >&2
    echo "    global:  $(user_settings), all your projects on this machine" >&2
    sl_where="$(ask 'install it? project/global/no' no)"
    case "$sl_where" in project|global) ;; *) sl_where=no ;; esac
  fi
  case "$sl_where" in
    project)
      if [[ $DO_SETTINGS -eq 0 ]]; then warn "--statusline project with --no-settings: .claude/settings.json left alone"
      else
        [[ -f "$DEST/ai-team/dashboard/statusline.sh" && $DO_DASHBOARD -eq 1 ]] || update_file "$SRC/dashboard/statusline.sh" "$DEST/ai-team/dashboard/statusline.sh"
        [[ $DRY -eq 1 ]] || chmod +x "$DEST/ai-team/dashboard/statusline.sh" 2>/dev/null || true
        settings_set "$DEST/settings.json" "status line" --statusline "$SL_PROJECT_CMD"
      fi ;;
    global)
      if [[ $DRY -eq 1 ]]; then echo "  + $(config_dir)/statusline.sh"
      else mkdir -p "$(config_dir)" && cp "$SRC/dashboard/statusline.sh" "$(config_dir)/statusline.sh" && chmod +x "$(config_dir)/statusline.sh"; fi
      settings_set "$(user_settings)" "status line" --statusline "bash \"$(config_dir)/statusline.sh\"" ;;
  esac
  if [[ -z "$cm" ]] && ! grep -qs 'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE' "$(user_settings)" && can_ask; then
    echo >&2
    log "Code Mode (experimental, off by default in Claude Code)"
    echo "    Claude writes JavaScript that makes several tool calls in one step, and Claude Code runs it in the" >&2
    echo "    session; each call still goes through your permissions and hooks (Ctrl+O shows the code). It may" >&2
    echo "    change or go away in any release. Only in an interactive terminal session, with a Claude" >&2
    echo "    subscription or Console login and a supported model (not -p, the SDK, IDE panels, Bedrock/Vertex)." >&2
    echo "    Claude Code ignores it in project settings: it can only go in $(user_settings) (all your projects)." >&2
    [[ "$(ask 'turn it on, globally? (y/N)' n)" =~ ^[yY] ]] && cm=global || cm=no
  fi
  if [[ "$cm" == global ]]; then
    settings_set "$(user_settings)" "Code Mode" --env CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1
    [[ $DRY -eq 1 ]] || echo "  Code Mode: open a new claude session and confirm \"Yes, turn on Code Mode\"; set it to 0 to turn off" >&2
  fi
fi

# ---------------------------------------------------------------------------
# 5e. test workers — per machine: AI_TEAM_MAX_WORKERS in .claude/settings.local.json (Claude Code puts it in the
#     environment of every command), read by the test commands of lib/workers.sh. Computed once, when a test command
#     reads it; a value already there is kept (--max-workers N|auto changes it, no leaves it alone). --render too:
#     it is how an older conf takes the limit, and the number is the machine's, not the project's
# ---------------------------------------------------------------------------
test_workers() {
  local f="$DEST/settings.local.json" rel_f=.claude/settings.local.json cur n g
  if [[ -z "$MAX_WORKERS_OPT" ]]; then
    [[ "${BACKEND_CMD_TEST:-}${FRONTEND_CMD_TEST:-}" == *AI_TEAM_MAX_WORKERS* ]] || return 0
  fi
  [[ "$MAX_WORKERS_OPT" == no ]] && return 0
  if [[ $ASKED_SETTINGS -eq 0 ]]; then
    [[ -z "$MAX_WORKERS_OPT" ]] || warn "--max-workers with --no-settings: $rel_f left alone"
    return 0
  fi
  cur=""
  [[ -f "$f" ]] && cur="$(sed -nE 's/.*"AI_TEAM_MAX_WORKERS"[[:space:]]*:[[:space:]]*"([^"]*)".*/\1/p' "$f" | head -1)"
  case "$MAX_WORKERS_OPT" in
    '')   [[ -n "$cur" ]] && { ok "test workers: $cur on this machine ($rel_f)"; return 0; }
          n="$(machine_max_workers)" ;;
    auto) n="$(machine_max_workers)" ;;
    *)    n="$MAX_WORKERS_OPT" ;;
  esac
  # a machine's number must never reach the other machines
  if git -C "$PROJ" ls-files --error-unmatch "$rel_f" >/dev/null 2>&1; then
    warn "test workers: $rel_f is in git (it should be per machine); not written, the gate uses 4. To set it: AI_TEAM_MAX_WORKERS=$n in your shell"
    return 0
  fi
  settings_set "$f" "test workers ($n on this machine)" --env "AI_TEAM_MAX_WORKERS=$n"
  [[ $DRY -eq 1 || ! -d "$PROJ/.git" ]] && return 0
  for g in "$rel_f" "$rel_f.bak-ai-team"; do
    grep -qsxF "$g" "$PROJ/.gitignore" || { printf '%s\n' "$g" >> "$PROJ/.gitignore"; ok "added   $g to .gitignore"; }
  done
}
test_workers

# ---------------------------------------------------------------------------
# 6. Final notes
# ---------------------------------------------------------------------------
echo
if [[ $DO_DASHBOARD -eq 1 ]]; then
  if command -v node >/dev/null 2>&1; then
    echo "  dashboard: node .claude/ai-team/dashboard/server.mjs   (http://127.0.0.1:4321/)" >&2
  else
    warn "dashboard installed, but 'node' was not found (Node 18+ is needed to run .claude/ai-team/dashboard/server.mjs)"
  fi
fi
if [[ $DO_AGENTS -eq 1 ]] && wanted_agent orchestrator; then
  if [[ -n "$DEFAULT_AGENT" ]]; then echo "  team: every session starts as $DEFAULT_AGENT" >&2
  else echo "  team: in a session, /team <request>; or right at startup: claude --agent orchestrator" >&2; fi
  grep -qs 'ai-team:onboarding' "$DEST/project-context.md" "$PROJ/CLAUDE.md" || \
    echo "  onboarding: run /onboarding in a session; the team investigates the project and records context, standards and environment" >&2
fi
[[ $OPENSPEC_MISSING -eq 1 ]] && warn "no 'openspec' CLI: the project has no openspec-* skills or /opsx:* commands. Run npm i -g $OPENSPEC_PKG and install.sh again"
if [[ "$PROFILE" == "generic" ]]; then
  ok "done. Check .claude/ai-team.conf (stack, branches, gate commands, docs, OUTPUT_LANGUAGE)"
  echo "  and .claude/project-context.md (add business rules below 'ai-team:notes')."
  echo "  After editing the conf: install.sh --render"
  [[ -z "${BACKEND_GATE:-}${FRONTEND_GATE:-}" ]] && warn "no gate command detected: fill in BACKEND_CMD_* / FRONTEND_CMD_* in the conf"
  [[ -z "${DOCS_STANDARDS:-}${BACKEND_DOCS_STANDARDS:-}${FRONTEND_DOCS_STANDARDS:-}" ]] && warn "no standards doc: create docs/standards.md and point DOCS_STANDARDS to it (the reviewer's yardstick)"
else
  ok "done. Agents of profile '$PROFILE' installed in $DEST/agents"
fi
# a successful run exits 0 (the [[ … ]] && warn lines above would otherwise leak their status)
exit 0
