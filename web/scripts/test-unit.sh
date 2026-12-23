#!/usr/bin/env bash
# Own the directory outside Vitest so even interrupted workers and the
# transform cache are covered. Never sweep a shared temporary directory.
set -eu
scratch=$(mktemp -d "${TMPDIR:-/tmp}/kemiri-unit-XXXXXXXX")
if [[ ${KEEP_TEST_FILES:-} == 1 ]]; then
    echo "Keeping test files in $scratch" >&2
else
    trap 'rm -rf -- "$scratch"' EXIT
fi
export TMPDIR="$scratch"
svelte-kit sync
vitest "$@"
