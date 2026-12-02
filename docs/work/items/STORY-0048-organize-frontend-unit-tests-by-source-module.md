---
id: STORY-0048
type: story
status: completed
created_at: 2026-12-02
parent: PRD-0001
depends_on:
  - STORY-0047
priority: 3
related: []
---

# Organize frontend unit tests by source module

## Outcome

Frontend unit suites follow the ownership of the TypeScript modules they exercise.

## Acceptance criteria

Group cases by the public behavior under test. Keep the existing behavioral coverage and make every module suite runnable through the unit gate and on its own. Retain the browser integration suite and application behavior.

## Verification plan

Compare the unit cases before and after reorganization, run selected module suites, and run the configured verification gates.

## Notes

### N001
The previous frontend suite ran 171 cases. Module ownership splits the five mixed cases into their direct contract and caller checks, yielding 176 cases. Every unit file runs independently with the existing Node runner. The coordinator and Fork controller retain their state-transition and recovery coverage with simulated dependencies, and journal validation runs directly against the recovery modules.

### N002
All seven configured gates passed with 176 frontend unit cases and 35 browser integration cases. All 43 unit test files also passed when run individually.

### N003
The owner approved closure on 2026-12-02. The unit suite reorganization shipped in commit acce6b0 through [PR #37](https://github.com/Levelleor/lorebound/pull/37). The local gate and individual-file results are recorded above. [GitHub Verify passed on the merge commit](https://github.com/Levelleor/lorebound/actions/runs/46948310673).
