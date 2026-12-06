#!/usr/bin/env bash
# Fixed load of each team agent in an installed project: what it always carries, whatever the task.
# That is its own file, .claude/project-context.md (every agent reads it first) and the skills named
# in its `skills:` field (Claude Code injects them whole when the agent starts). Stack skills are read
# on demand and do not count.
#   scripts/context-load.sh <project>            table: agent, own file, context, skills, words, bytes
#   scripts/context-load.sh --plain <project>    "<agent> <words>" per agent and a "total <words>" line
# Words are tokens between blanks (what `wc -w` counts), the unit of the ceilings in tests/run.sh; counted
# with awk so the number is the same on Linux and macOS. Reads only; writes nothing.
set -euo pipefail

usage() { sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }

plain=0
if [[ "${1:-}" == "--plain" ]]; then plain=1; shift; fi
[[ $# -eq 1 ]] || usage
proj="$1/.claude"
[[ -d "$proj/agents" ]] || { echo "context-load: no .claude/agents in $1" >&2; exit 1; }

words() { if [[ -f "$1" ]]; then awk '{ n += NF } END { print n + 0 }' "$1"; else echo 0; fi; }
bytes() { if [[ -f "$1" ]]; then wc -c < "$1" | tr -d ' '; else echo 0; fi; }
# the skills an agent preloads: the `skills:` line of its frontmatter (between the first two `---`)
preloaded() { awk 'NR==1 && /^---/ {f=1; next} f && /^---/ {exit} f' "$1" | sed -n 's/^skills:[[:space:]]*//p' | tr -s ', ' ' ' | sed 's/ $//'; }

ctx_w="$(words "$proj/project-context.md")"; ctx_b="$(bytes "$proj/project-context.md")"
sum_w=0; sum_b=0
[[ $plain -eq 1 ]] || printf '%-13s %6s %7s %6s %6s %7s  %s\n' agent own context skills words bytes preloaded
for file in "$proj"/agents/*.md; do
  [[ -f "$file" ]] || continue
  name="$(basename "$file" .md)"
  own_w="$(words "$file")"; own_b="$(bytes "$file")"
  list="$(preloaded "$file")"
  sk_w=0; sk_b=0
  for skill in $list; do
    sk_w=$((sk_w + $(words "$proj/skills/$skill/SKILL.md")))
    sk_b=$((sk_b + $(bytes "$proj/skills/$skill/SKILL.md")))
  done
  tot_w=$((own_w + ctx_w + sk_w)); tot_b=$((own_b + ctx_b + sk_b))
  sum_w=$((sum_w + tot_w)); sum_b=$((sum_b + tot_b))
  if [[ $plain -eq 1 ]]; then printf '%s %d\n' "$name" "$tot_w"
  else printf '%-13s %6d %7d %6d %6d %7d%s\n' "$name" "$own_w" "$ctx_w" "$sk_w" "$tot_w" "$tot_b" "${list:+  $list}"; fi
done
if [[ $plain -eq 1 ]]; then printf 'total %d\n' "$sum_w"
else printf '%-13s %6s %7s %6s %6d %7d\n' total '' '' '' "$sum_w" "$sum_b"; fi
