#!/usr/bin/env bash
# Run from the trusted fork checkout. Never execute code from the candidate.
set -euo pipefail
upstream=${1:?missing upstream revision}
report=$(mktemp)
trap 'rm -f "$report"' EXIT
status=0
git merge-tree --write-tree --name-only -z HEAD "$upstream" >"$report" || status=$?
if (( status > 1 )); then exit "$status"; fi
mapfile -d '' -t fields < "$report"
tree=${fields[0]}
[[ $tree =~ ^[0-9a-f]{40}$ ]]
if (( status )); then
  # Only a normal content conflict in the generated index can be discarded.
  # Git lists every conflicted path before the first empty field.
  if [[ ${fields[1]} != design/SCREENS.md || ${fields[2]} != "" ]]; then
    echo "::error::Overlapping source edits need review. No changes pushed." >&2
    for path in "${fields[@]:1}"; do
      [[ -n $path ]] || break
      printf 'Conflicted path: %q\n' "$path" >&2
    done
    exit 1
  fi
  for ref in HEAD "$upstream" "$tree"; do
    [[ $(git ls-tree "$ref" -- design/SCREENS.md) == '100644 blob '* ]]
  done
  echo 'Resolving the generated screen catalog from the combined prototype.' >&2
  if [[ -n ${CATALOG:-} ]]; then
    blob=$(printf '%s' "$CATALOG" | base64 --decode | git hash-object -w --stdin)
    git read-tree "$tree"
    git update-index --cacheinfo "100644,$blob,design/SCREENS.md"
    tree=$(git write-tree)
  elif [[ ${PLAN:-} == yes ]]; then
    echo "regenerate=true" >> "$GITHUB_OUTPUT"
  else
    echo "::error::Missing tested screen catalog." >&2
    exit 1
  fi
fi
if ! git diff --quiet HEAD "$tree" -- .github/workflows .github/scripts; then
  echo "::error::Upstream changed automation. Review it before merging." >&2
  exit 1
fi
printf '%s\n' "$tree"
