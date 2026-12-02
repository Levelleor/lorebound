---
id: NOTE-0069
type: note
status: inbox
created_at: 2026-12-02
source: STORY-0047
related: []
---

# Frontend test suite isolation and directory layout

## Discovery

Replaced the manually ordered `frontend/scripts/check-browser.mjs` suite with 35 independently runnable cases discovered by Node’s test runner. Frontend unit tests are in [`frontend/tests/unit`](../../../frontend/tests/unit/) and browser integration tests are grouped by feature in [`frontend/tests/integration`](../../../frontend/tests/integration/).

Each integration case starts the real Wails server with its own temporary SQLite library and sets up the adventures or model profiles it needs. Shared fixtures handle host and browser lifecycle, local model responses, and exact restart comparisons. Narration and Lorebook scenarios were split by responsibility, and save and Fork recovery outcomes became individually selectable cases.

Run the full browser suite with `npm --prefix frontend run test:integration`. The [development guide](../../development.md) shows how to run a single file or filter by name. The existing [`scripts/verify-host.sh`](../../../scripts/verify-host.sh) helper still runs the host request checks and invokes the browser suite through `gate-07-browser-host`.

All seven `agentctl verify` gates passed locally, including 171 frontend unit tests and 35 browser cases. The browser gate completed in 2 minutes 48 seconds.

## Classification

Development workflow and verification evidence.
