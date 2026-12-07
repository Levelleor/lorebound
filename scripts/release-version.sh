#!/usr/bin/env bash
set -euo pipefail

before=${1:?Supply the commit before the push}
promotion=.github/promote-release.txt
release_it=.github/release-tools/node_modules/.bin/release-it

if [[ $before =~ ^0+$ ]]; then
  before=$(git hash-object -t tree /dev/null)
fi
changed=$(git diff --name-only "$before" HEAD -- "$promotion")
if [[ -n $changed ]]; then
  candidate=$(git show "HEAD:$promotion")
  if [[ ! $candidate =~ ^v[0-9]+\.[0-9]+\.[0-9]+-(alpha|beta|rc)\.[0-9]+$ ]] ||
     ! git merge-base --is-ancestor "refs/tags/$candidate" HEAD; then
    echo 'The promotion file must name an existing candidate tag in this history' >&2
    exit 1
  fi
  # A patch increment of a prerelease resolves to the stable version of that series.
  "$release_it" patch --ci --release-version --git.tagMatch="$candidate"
  exit
fi

existing=$(git tag --points-at HEAD --list 'v[0-9]*')
if [[ -n $existing ]]; then
  if [[ ! $existing =~ ^v[0-9]+\.[0-9]+\.[0-9]+-(alpha|beta|rc)\.[0-9]+$ ]]; then
    echo 'Expected a single candidate tag on this commit' >&2
    exit 1
  fi
  printf '%s\n' "${existing#v}"
  exit
fi

bump=()
latest=$("$release_it" --ci --release-version --no-increment)
if [[ $latest == 0.0.0 ]]; then
  bump=(minor)
elif [[ $latest == *-* ]]; then
  bump=(prerelease)
fi
"$release_it" "${bump[@]}" --ci --release-version --preRelease
