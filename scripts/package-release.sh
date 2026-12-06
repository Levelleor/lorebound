#!/usr/bin/env bash
set -euo pipefail

output_dir=${1:?Supply an output directory}
version=$(cat version.txt)
source_commit=$(git rev-parse HEAD)
manifest_version=$(jq -er '."."' .release-please-manifest.json)
committed_version=$(git show HEAD:version.txt)
previous_version=$(git show HEAD^:version.txt)
if [[ ! $version =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ || $version == 0.0.0 ]] ||
   [[ $manifest_version != "$version" ||
      $committed_version != "$version" ||
      $previous_version == "$version" ||
      $(bin/lorebound --version) != "$version" ]]; then
  echo 'Expected a new committed release version shared by the manifest and executable' >&2
  exit 1
fi

build_info=$(go version -m bin/lorebound)
for setting in "vcs.revision=$source_commit" vcs.modified=false GOOS=linux GOARCH=amd64 CGO_ENABLED=0; do
  if ! grep -Fxq $'\tbuild\t'"$setting" <<< "$build_info"; then
    echo "Release executable has incorrect build metadata: $setting" >&2
    exit 1
  fi
done

package="lorebound-v${version}-linux-x86_64"
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging/$package/fonts" "$output_dir"
install -m 0755 bin/lorebound "$staging/$package/lorebound"
install -m 0644 LICENSE "$staging/$package/LICENSE"
install -m 0644 docs/release-quick-start.md "$staging/$package/README.md"
install -m 0644 frontend/static/fonts/OFL-*.txt "$staging/$package/fonts/"
printf '%s\n' "$source_commit" > "$staging/$package/SOURCE-COMMIT.txt"
tar -czf "$output_dir/$package.tar.gz" -C "$staging" "$package"
printf '%s\n' "$package.tar.gz"
