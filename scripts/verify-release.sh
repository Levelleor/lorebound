#!/usr/bin/env bash
set -euo pipefail

version=${1:?Supply a release version}
archive=${2:?Supply a release archive}
package="lorebound-v${version}-linux-x86_64"
if [[ ${archive##*/} != "$package.tar.gz" ]]; then
  echo 'Archive name does not match the release version' >&2
  exit 1
fi

destination=$(mktemp -d)
trap 'rm -rf "$destination"' EXIT
tar -xzf "$archive" -C "$destination"
extracted="$destination/$package"

test "$(cat "$extracted/SOURCE-COMMIT.txt")" = "$(git rev-parse HEAD)"
test "$(cd "$extracted" && ./lorebound --version)" = "$version"
cmp "$extracted/LICENSE" LICENSE
cmp "$extracted/README.md" docs/release-quick-start.md
for notice in frontend/static/fonts/OFL-*.txt; do
  cmp "$extracted/fonts/${notice##*/}" "$notice"
done

LOREBOUND_PACKAGE_DIR="$extracted" node --test --test-timeout=90000 \
  frontend/tests/integration/release/package-smoke.mjs
