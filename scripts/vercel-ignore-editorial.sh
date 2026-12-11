#!/bin/sh
# Vercel: 0 skips the build, 1 builds normally. GitHub Actions publishes the briefs.
[ "${VERCEL_ENV:-}" = production ] && [ "${VERCEL_GIT_COMMIT_REF:-}" = main ] || exit 1
previous=${VERCEL_GIT_PREVIOUS_SHA:-}
[ -n "$previous" ] || exit 1
case "$previous" in *[!0-9a-f]*) exit 1 ;; esac
git merge-base --is-ancestor "$previous" HEAD >/dev/null 2>&1 || exit 1

# Only skip a non-empty diff. A manual redeploy of the same commit can still build.
git diff --quiet --no-ext-diff --no-renames "$previous" HEAD -- .
[ "$?" -eq 1 ] || exit 1
git diff --quiet --no-ext-diff --no-renames "$previous" HEAD -- . \
  ':(exclude,top)content/briefs/**' ':(exclude,top)content/post-covers/**'
[ "$?" -eq 0 ] || exit 1
exit 0
