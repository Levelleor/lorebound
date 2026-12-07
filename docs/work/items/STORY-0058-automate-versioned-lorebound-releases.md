---
id: STORY-0058
type: story
status: completed
created_at: 2026-12-06
parent: PRD-0054
depends_on:
  - STORY-0011
priority: 3
related: []
---

# Automate versioned Lorebound releases

## Outcome

Run one gated release workflow on pushes to `main`. Use release-it to calculate candidate and stable versions for tested Linux x86-64 downloads on GitHub Releases. This is a bounded delivery slice related to the [platform and release tracker](STORY-0010-end-to-end-product-verification-platform-release-audit-and-outst.md).

## Acceptance criteria

The owner requested the release-it workflow and promotion PR on 2026-12-06, replacing the original Release Please workflow.

1. **Calculate each version with release-it.** Every successful push to `main` publishes a numbered RC, starting at `0.1.0-rc.1`. The prerelease identifier is configurable in release-it. A promotion PR updates `.github/promote-release.txt` to name an existing candidate tag. Only the push changing that file can publish the corresponding stable version. Later pushes resume candidates. GitHub generates the release notes.
2. **Package a standalone Linux x86-64 executable.** The `.tar.gz` contains `lorebound` with the embedded browser UI, a quick-start guide, the project license and bundled font notices. The package identifies its source commit. A tester can extract it, run the executable, open the printed localhost URL and stop the process with Ctrl+C. Running it requires no source checkout, Go, Node or npm.
3. **Publish the exact archive CI tested.** Run the existing application checks on the pushed commit. On a clean Ubuntu runner, extract the release archive and launch its binary against a disposable library. In a browser, create an adventure, generate and explicitly accept a turn using built-in Simulation, restart the host on the same library, and verify that the accepted turn reopens. After both gates pass, create the matching Git tag on that commit and publish the tested archive to GitHub Releases.
4. **Keep release identity consistent and retries safe.** The release-it version, Git tag, archive name and `lorebound --version` agree. A failed run can be retried for the same version and commit. A rerun after success leaves the published asset intact. A conflicting tag or release version fails without overwriting the existing release.

## Verification plan

Verify the bootstrap, RC numbering, promotion to stable and return to RC numbering on a later push. Verify that changing the prerelease identifier produces the requested channel. Exercise the release workflow with a failed application check and a failed package smoke test to confirm publication is gated. Verify that a successful run packages and tests the same archive it publishes, with a matching commit and version. Exercise retries after failure and after successful publication, including a tag that already points to a different commit.

## Notes

### N001
Release Please is limited to release PR proposals. GitHub Release publication runs only after Verify and the extracted Linux archive smoke test on the merge commit. Local checks exercised Release Please 17.6.0 version proposals, a real extracted 0.1.0 archive with Simulation and restart, and simulated GitHub publish retries and conflicts. Hosted Actions and publication remain to be exercised.

### N002
The owner replaced Release Please with release-it and a promotion PR. A single main push workflow runs Verify, calculates the version, smoke-tests the extracted archive and publishes. The promotion file pins the candidate tag for the stable release.

### N003
The owner approved closure on 2026-12-06 after [PR #39](https://github.com/Levelleor/lorebound/pull/39) merged to `main` as `6099a7b`. The [first Release run](https://github.com/Levelleor/lorebound/actions/runs/47727012478) passed repository and application checks, smoke-tested the extracted Linux x86-64 archive, and published that archive as [v0.1.0-rc.1](https://github.com/Levelleor/lorebound/releases/tag/v0.1.0-rc.1). The run verified initial candidate publication. The verification plan also covers later candidates, stable promotion, failure gating, retries, and tag conflicts.
