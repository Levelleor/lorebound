---
id: STORY-0059
type: story
status: implemented
created_at: 2026-12-08
parent: PRD-0054
depends_on:
  - STORY-0058
priority: 3
related: []
---

# Reduce GitHub Actions artifact storage

## Outcome

Reduce routine browser diagnostics storage while preserving visual review, repository checks and versioned release delivery.

## Acceptance criteria

1. Passing routine Verify jobs and cancelled jobs skip the artifact upload. Failed browser verification and explicit manual capture requests can upload diagnostics for two days. An upload error does not change the verification verdict.
2. Release versioning, verification, Linux archive smoke testing and direct publication to GitHub Releases continue through the existing workflow.
3. Document how to request captures and record the storage audit, cleanup scope and rationale.

## Verification plan

Run the registered local gates and check the workflow conditions for ordinary success, browser failure, cancellation, explicit capture requests and the reusable release call.

## Notes

### N001
The 2026-12-08 GitHub audit found 12 browser-diagnostics bundles totaling 373 MiB. Verify uploaded PNGs and logs on every completed application attempt and kept them for seven days, including runs called by Release. Routine passing runs now skip the upload. Failed browser verification and manually requested screenshots get two days of retention. Upload is best-effort so artifact storage cannot fail an otherwise passing gate. The release job smoke-tests the Linux archive and publishes that exact file directly to GitHub Releases. The audit confirmed the Linux asset on v0.1.0-rc.2.

Deleted ten routine successful-run bundles, freeing about 328 MiB of current artifact storage. GitHub then listed only the manually dispatched capture and the cancelled attempt, totaling about 45 MiB. Workflow runs, logs and release assets were retained.
