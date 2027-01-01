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

# Opens an issue, so a branch nobody merged is not forgotten. Needs GH_TOKEN; without it the failed step is the only sign.
tell() {
  [ -n "${GH_TOKEN:-}" ] && [ -n "${GITHUB_REPOSITORY:-}" ] || return 0
  gh issue create --repo "$GITHUB_REPOSITORY" --label needs-attention --title "Saved results need merging ($rescue)" --body "$1

Run: ${GITHUB_SERVER_URL:-https://github.com}/$GITHUB_REPOSITORY/actions/runs/${GITHUB_RUN_ID:-}" || echo "::warning::The issue about this couldn't be opened."
}
# This repository, or the private task bank? The address itself is never printed: it can hold a token.
here=$(git remote get-url origin)
here=${here%.git}
if [ "${here%"/${GITHUB_REPOSITORY:-none}"}" != "$here" ]; then ours=1 where="this repository"; else ours="" where="the private task bank"; fi
how=""
[ -n "$ours" ] && how=" The whole change is in the run's log: copy it into a file and use git am."

rescue="rescued-results-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}"
if git push -q origin "HEAD:refs/heads/$rescue"; then
  echo "::error::The results couldn't be saved to $to. They are safe on the branch $rescue: merge it by hand."
  tell "\"$message\" couldn't be saved to $to. Everything is on the branch $rescue of $where. Merge it, then close this."
else
  echo "::error::The results couldn't be pushed anywhere."
  tell "\"$message\" couldn't be pushed anywhere in $where.$how"
  # The log is as public as the repository, so only this repository's own files are printed, never the private task bank's.
  if [ -n "$ours" ]; then
    # Nothing inside the results may be read as a command to the runner.
    stop="results-${RANDOM}${RANDOM}${RANDOM}"
    echo "::stop-commands::$stop"
    git format-patch -1 --stdout HEAD
    echo "::$stop::"
  else
    git show --stat HEAD
  fi
fi
exit 1
