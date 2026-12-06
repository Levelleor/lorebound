#!/usr/bin/env bash
set -euo pipefail

archive=${1:?Supply the tested release archive}
tested_sha256=${2:?Supply the archive checksum from the smoke test}
repository=${GITHUB_REPOSITORY:?Set GITHUB_REPOSITORY}
version=$(cat version.txt)
tag="v$version"
asset_name="lorebound-$tag-linux-x86_64.tar.gz"
source_commit=$(git rev-parse HEAD)
ref="refs/tags/$tag"
releases="repos/$repository/releases"

fail() {
  echo "$*" >&2
  exit 1
}

[[ ${archive##*/} == "$asset_name" && $tested_sha256 =~ ^[0-9a-f]{64}$ ]] ||
  fail 'Expected a versioned archive and a SHA-256 checksum'
printf '%s  %s\n' "$tested_sha256" "$archive" | sha256sum --check --status ||
  fail 'Archive differs from the one tested in the browser'

remote_tag_commit() {
  git -c credential.helper= -c 'credential.helper=!gh auth git-credential' \
    ls-remote origin "$ref" "$ref^{}" |
    awk -v ref="$ref" '$2 == ref { tag = $1 } $2 == ref "^{}" { peeled = $1 }
      END { if (peeled != "") print peeled; else if (tag != "") print tag }'
}

matches=$(gh api --paginate --slurp "$releases?per_page=100" |
  jq -c --arg tag "$tag" '[.[][] | select(.tag_name == $tag)]')
[[ $(jq length <<< "$matches") -le 1 ]] || fail "Multiple releases use $tag"
release=$(jq -c '.[0] // empty' <<< "$matches")
tag_commit=$(remote_tag_commit)
[[ -z $tag_commit || $tag_commit == "$source_commit" ]] ||
  fail "$tag already points to $tag_commit, expected $source_commit"

release_id=''
asset_state=''
recorded_sha256=''
if [[ -n $release ]]; then
  release_id=$(jq -er '.id' <<< "$release")
  [[ $tag_commit == "$source_commit" ]] || fail "Release $tag is missing its source tag"
  recorded_sha256=$(jq -r '.body // ""' <<< "$release" |
    sed -nE "s/^<!-- Lorebound release $source_commit sha256:([0-9a-f]{64}) -->$/\1/p")
  [[ $recorded_sha256 =~ ^[0-9a-f]{64}$ ]] || fail "Conflicting release exists for $tag"

  asset=$(jq -c --arg name "$asset_name" '.assets[] | select(.name == $name)' <<< "$release")
  asset_state=$(jq -r '.state // ""' <<< "$asset")
  if [[ $asset_state == uploaded ]]; then
    [[ $(jq -r '.digest' <<< "$asset") == "sha256:$recorded_sha256" ]] ||
      fail "Existing $tag asset has a different checksum"
  fi

  if [[ $(jq -r '.draft' <<< "$release") == false ]]; then
    [[ $asset_state == uploaded ]] || fail "Published $tag is missing the release archive"
    printf '%s is already published at %s\n' "$tag" "$source_commit"
    exit 0
  fi
  [[ -z $asset_state || $asset_state == starter || $asset_state == uploaded ]] ||
    fail "Unexpected asset state for $tag: $asset_state"
fi

notes=$(awk -v version="$version" '
  /^##+ (\[)?[0-9]/ {
    if (found) exit
    if ($2 != version && index($2, "[" version "]") != 1) exit 1
    found = 1
  }
  found { print }
  END { if (!found) exit 1 }
' CHANGELOG.md) || fail "Changelog must begin with the $version release notes"
notes="$notes"$'\n\n'"<!-- Lorebound release $source_commit sha256:$tested_sha256 -->"

if [[ -z $tag_commit ]]; then
  gh api --method POST "repos/$repository/git/refs" -f ref="$ref" -f sha="$source_commit" >/dev/null
fi
if [[ -z $release_id ]]; then
  release_id=$(gh api --method POST "$releases" -f tag_name="$tag" -f target_commitish="$source_commit" \
    -f name="Lorebound $tag" -f body="$notes" -F draft=true --jq .id)
fi

# A failed upload can leave an empty starter asset on our draft.
if [[ $asset_state == starter ]]; then
  asset_id=$(jq -er '.id' <<< "$asset")
  gh api --method DELETE "$releases/assets/$asset_id"
fi
if [[ $asset_state != uploaded ]]; then
  if [[ -n $recorded_sha256 && $recorded_sha256 != "$tested_sha256" ]]; then
    gh api --method PATCH "$releases/$release_id" -f body="$notes" >/dev/null
  fi
  gh release upload "$tag" "$archive" --repo "$repository"
  gh api "$releases/$release_id" |
    jq -e --arg name "$asset_name" --arg digest "sha256:$tested_sha256" \
      '.draft and any(.assets[]; .name == $name and .state == "uploaded" and .digest == $digest)' >/dev/null ||
    fail 'GitHub did not retain the tested archive checksum on the draft'
fi

[[ $(remote_tag_commit) == "$source_commit" ]] || fail "$tag no longer points to $source_commit"
gh api --method PATCH "$releases/$release_id" -F draft=false --jq .html_url
