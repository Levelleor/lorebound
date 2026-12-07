#!/usr/bin/env bash
set -euo pipefail

version=${1:?Supply a release version}
output_dir=${2:?Supply an output directory}
source_commit=$(git rev-parse HEAD)
if [[ ! $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta|rc)\.[0-9]+)?$ ]]; then
  echo 'Expected a release-it version' >&2
  exit 1
fi

package="lorebound-v${version}-linux-x86_64"
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging/$package/fonts" "$output_dir"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -tags server -buildvcs=true \
  -ldflags "-X main.projectVersion=$version" -o "$staging/$package/lorebound" .
if ! go version -m "$staging/$package/lorebound" | grep -Fx $'\tbuild\tvcs.modified=false' >/dev/null; then
  echo 'Build the release from a clean checkout' >&2
  exit 1
fi
install -m 0644 LICENSE "$staging/$package/LICENSE"
install -m 0644 docs/release-quick-start.md "$staging/$package/README.md"
install -m 0644 frontend/static/fonts/OFL-*.txt "$staging/$package/fonts/"
printf '%s\n' "$source_commit" > "$staging/$package/SOURCE-COMMIT.txt"
tar -czf "$output_dir/$package.tar.gz" -C "$staging" "$package"
printf '%s\n' "$package.tar.gz"
