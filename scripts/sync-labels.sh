#!/usr/bin/env bash
# Create or update the GitHub labels listed in .github/labels.yml.
# Needs the gh CLI, signed in with permission to manage labels on the repository.
# Usage: scripts/sync-labels.sh [owner/repo]   (defaults to the repository gh resolves here)
# Pass --dry-run as the first argument to print the gh commands instead of running them.
set -euo pipefail

dry_run=0
if [[ "${1:-}" == "--dry-run" ]]; then
  dry_run=1
  shift
fi
repo_args=()
if [[ -n "${1:-}" ]]; then
  repo_args=(--repo "$1")
fi

labels_file="$(cd "$(dirname "$0")/.." && pwd)/.github/labels.yml"

# Strip surrounding single or double quotes from a YAML scalar.
unquote() {
  local value="$1"
  value="${value#\'}"
  value="${value%\'}"
  value="${value#\"}"
  value="${value%\"}"
  printf '%s' "$value"
}

apply() {
  local name="$1" color="$2" description="$3"
  if [[ -z "$name" ]]; then
    return
  fi
  local cmd=(gh label create "$name" --color "$color" --description "$description" --force)
  if ((${#repo_args[@]} > 0)); then
    cmd+=("${repo_args[@]}")
  fi
  if ((dry_run)); then
    printf '%q ' "${cmd[@]}"
    printf '\n'
  else
    "${cmd[@]}"
  fi
}

name="" color="" description=""
while IFS= read -r line || [[ -n "$line" ]]; do
  case "$line" in
    '#'* | '') ;;
    '- name: '*)
      apply "$name" "$color" "$description"
      name="$(unquote "${line#- name: }")"
      color="" description=""
      ;;
    '  color: '*) color="$(unquote "${line#  color: }")" ;;
    '  description: '*) description="$(unquote "${line#  description: }")" ;;
    *)
      echo "sync-labels: cannot read this line of $labels_file: $line" >&2
      exit 2
      ;;
  esac
done <"$labels_file"
apply "$name" "$color" "$description"
