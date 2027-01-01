#!/usr/bin/env bash
# Builds noshow-scan from the coach commit in ./coach-revision and puts it, with
# the report schema of that commit, in the directory given as the one argument.
set -euo pipefail

out="$(mkdir -p "$1" && cd "$1" && pwd)"
revision="$(cat "$(dirname "$0")/coach-revision")"
if [[ ! "$revision" =~ ^[0-9a-f]{40}$ ]]; then
    echo "coach-revision must hold a full commit SHA" >&2
    exit 1
fi
source_directory="$(mktemp -d)"
trap 'rm -rf "$source_directory"' EXIT

git -C "$source_directory" init --quiet
git -C "$source_directory" fetch --quiet --depth 1 https://github.com/lousy-agents/coach.git "$revision"
git -C "$source_directory" checkout --quiet FETCH_HEAD
cd "$source_directory"
CGO_ENABLED=0 go build -trimpath -o "$out/noshow-scan" ./cmd/noshow-scan
spec_version="$(sed -n 's/.*"spec_version": *"\([^"]*\)".*/\1/p' pkg/noshow/spec/version.json)"
cp "pkg/noshow/schemas/$spec_version/report.schema.json" "$out/report.schema.json"
