---
id: STORY-0047
type: story
status: completed
created_at: 2026-12-02
parent: PRD-0001
depends_on: []
priority: 3
related: []
---

# Refactor frontend verification into independent integration tests

## Outcome

Frontend unit and browser integration tests live under tests/unit and tests/integration. Integration cases are discoverable by the test runner and independently runnable by name or file.

## Acceptance criteria

Replace the central browser scenario runner with named tests and focused shared fixtures. Preserve the real Wails/Go/SQLite path, provider fixtures, artifacts, host checks, exact restart coverage and CI gate. Keep application behavior unchanged.

## Verification plan

Run the focused test entry point, then all configured agentctl verification gates.

## Notes

### N001
The former browser runner coupled features through shared SQLite state and a manually ordered list. The replacement uses Node test discovery and a disposable Wails host per case, with explicit seeds for the former order dependencies. Browser/provider fixtures and exact restart comparisons are reusable, and the existing verification gate still runs the loopback request checks and browser coverage.

### N002
The owner approved closure on 2026-12-02. The browser integration refactor shipped in commit acce6b0 through [PR #37](https://github.com/Levelleor/lorebound/pull/37). [NOTE-0069](../../knowledge/inbox/NOTE-0069-frontend-test-suite-isolation-and-directory-layout.md) records all seven local gates passing, including 35 browser integration cases. [GitHub Verify passed on the merge commit](https://github.com/Levelleor/lorebound/actions/runs/46948310673).
