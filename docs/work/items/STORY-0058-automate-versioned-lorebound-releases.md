---
id: STORY-0058
type: story
status: implemented
created_at: 2026-12-06
parent: PRD-0054
depends_on:
  - STORY-0011
priority: 3
related: []
---

# Automate versioned Lorebound releases

## Outcome

Use Release Please to propose Lorebound versions and changelogs. Merging the release PR starts a gated workflow that publishes a tested Linux x86-64 download on GitHub Releases. This is a bounded delivery slice related to the [platform and release tracker](STORY-0010-end-to-end-product-verification-platform-release-audit-and-outst.md).

## Acceptance criteria

The owner accepted Release Please and these criteria on 2026-12-06.

1. **Propose the next version and changelog automatically.** Release Please uses Conventional Commit prefixes on merged changes to prepare a release PR with the project version and changelog. Seed the first release at `0.1.0`. A `fix:` can take `0.1.0` to `0.1.1`, and a `feat:` can take it to `0.2.0`. Moving to `1.0.0` requires an explicit decision. Routine merges can update the release PR. Merging the release PR into `main` is the decision to publish.
2. **Package a standalone Linux x86-64 executable.** The `.tar.gz` contains `lorebound` with the embedded browser UI, a quick-start guide, the project license and bundled font notices. The package identifies its source commit. A tester can extract it, run the executable, open the printed localhost URL and stop the process with Ctrl+C. Running it requires no source checkout, Go, Node or npm.
3. **Publish the exact archive CI tested.** On the release PR merge commit, run the existing application checks. On a clean Ubuntu runner, extract the release archive and launch its binary against a disposable library. In a browser, create an adventure, generate and explicitly accept a turn using built-in Simulation, restart the host on the same library, and verify that the accepted turn reopens. After both gates pass, create the matching Git tag on that commit and publish the tested archive to GitHub Releases.
4. **Keep release identity consistent and retries safe.** The committed project version, Git tag, archive name and `lorebound --version` agree. A failed run can be retried for the same version and commit. A rerun after success leaves the published asset intact. A conflicting tag or release version fails without overwriting the existing release.

## Verification plan

Verify the version proposal and changelog for fix and feature commits and the 0.1.0 bootstrap. Exercise the release workflow with a failed application check and a failed package smoke test to confirm publication is gated. Verify that a successful run packages and tests the same archive it publishes, with a matching commit and version. Exercise retries after failure and after successful publication, including a tag that already points to a different commit.

## Notes

### N001
Release Please is limited to release PR proposals. GitHub Release publication runs only after Verify and the extracted Linux archive smoke test on the merge commit. Local checks exercised Release Please 17.6.0 version proposals, a real extracted 0.1.0 archive with Simulation and restart, and simulated GitHub publish retries and conflicts. Hosted Actions and publication remain to be exercised.
