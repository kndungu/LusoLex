#!/bin/sh
# Run from app/. Retain the serving shell and immutable files from past releases.
set -eu
test -z "$(git status --porcelain --untracked-files=no)" || { echo "Commit the reviewed content first"; exit 1; }
git fetch origin main gh-pages
test "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)"
node tools/course-feed.mjs
export GIT_DIR="$(git rev-parse --absolute-git-dir)"
export GIT_WORK_TREE="$PWD/dist"
temp=$(mktemp -d)
trap 'rm -f "$temp/index" "$temp/files"; rmdir "$temp"' EXIT
export GIT_INDEX_FILE="$temp/index"
cd dist
git read-tree origin/gh-pages
# Explicit allowlist from the generator, never sweep untracked local files.
node --input-type=module -e "import {contentFiles} from '../content.ts'; for(const path of (await contentFiles()).keys()) console.log(path)" > "$temp/files"
git add -f --pathspec-from-file="$temp/files"
tree=$(git write-tree)
if test "$tree" = "$(git rev-parse origin/gh-pages^{tree})"; then echo "Content already current"; exit 0; fi
if test "${1:-}" = "--check"; then git diff --shortstat origin/gh-pages "$tree"; exit 1; fi
release=$(git commit-tree "$tree" -p origin/gh-pages -m "Publish verified public courses and media")
git diff --shortstat origin/gh-pages "$release"
git push origin "${release}:refs/heads/gh-pages"
