#!/usr/bin/env bash
# Saves what a run produced: commits the given paths and pushes them, trying again when the network drops or another
# run pushed first. Answers already paid for are in there, so one lost race must not lose them. If main still won't take
# the commit, it goes to a branch of its own and the step fails, so somebody sees it.
#
#   scripts/save-results.sh "Commit message" data [more paths]
#   SAVE_TO=redo-results-123 scripts/save-results.sh "Commit message" data    # a new branch instead of main
set -uo pipefail
message=$1
shift
to=${SAVE_TO:-main}
tries=${SAVE_TRIES:-5}
pause=${SAVE_PAUSE:-5}

git config user.name "agent-report-card-bot"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
for path in "$@"; do
  if [ -e "$path" ]; then git add -- "$path" || exit 1; fi
done
if git diff --cached --quiet; then
  echo "Nothing to save."
  exit 0
fi
git commit -q -m "$message" || exit 1

for n in $(seq 1 "$tries"); do
  if [ "$to" != main ] || git pull -q --rebase --autostash origin main; then
    if git push -q origin "HEAD:refs/heads/$to"; then
      echo "Saved to $to."
      if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "pushed=true" >> "$GITHUB_OUTPUT"; fi
      exit 0
    fi
  else
    # Two runs changed the same lines. Go back to our own commit, whole.
    git rebase --abort 2>/dev/null || true
  fi
  echo "Saving didn't work (try $n of $tries)."
  [ "$n" -lt "$tries" ] && sleep $((pause * n))
done

rescue="rescued-results-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}"
if git push -q origin "HEAD:refs/heads/$rescue"; then
  echo "::error::The results couldn't be saved to $to. They are safe on the branch $rescue: merge it by hand."
else
  echo "::error::The results couldn't be saved anywhere. Copy them from this log's commit before the runner goes."
  git show --stat HEAD
fi
exit 1
