---
id: STORY-0016
type: story
status: completed
parent: PRD-0005
depends_on:
- STORY-0002
priority: 3
related:
- PRD-0006
- PRD-0052
- STORY-0003
---

# Shared latest Story composer draft

## Outcome

Shared latest Story composer draft.

[Legacy task: DEV-003C](https://github.com/Levelleor/lorebound/blob/84f151c8cdee3178cf6fc123eb7ca7614be4a28e/planning/development/TASKS.md#dev-003c)

**Bounded delivery verified and merged:** [PR #13](https://github.com/Levelleor/lorebound/pull/13), confirmed on source main at `3632386d407efc0e40bfe9a8c9e7916a9fef9199`. Broader IDEA delivery is not inferred.

## Acceptance criteria

See the scoped requirement inventory below and primary PR verification.

## Verification plan and evidence

[Pinned source requirements or delivery evidence](https://github.com/Levelleor/lorebound/blob/84f151c8cdee3178cf6fc123eb7ca7614be4a28e/planning/development/requirements/DEV-003C.md)

The user's 2026-11-06 launch authorises auditing DEV-003 and selecting one bounded child. This child saves and restores unfinished **Story composer input** in the existing Go-owned library. It also carries the previously requested workflow/evidence maintenance as its prerequisite in [primary PR #13](https://github.com/Levelleor/lorebound/pull/13). Application/source/coverage review PASS for `1cd6ed4`; [readiness-head CI PASS](https://github.com/Levelleor/lorebound/actions/runs/42275447337) covers `d9427f7` with unchanged application sources. Actual CI Dark/Bright draft captures and the readiness delta were independently reviewed.

The user accepted the hands-on review handoff and explicitly approved finalising/merging PR #13 on 2026-11-06: “looks good, don't forget to kill the server and merge close this one”. Both review servers were stopped and their persistent data preserved. **This prepared closure becomes effective only after the checked final head of PR #13 is confirmed merged.** At that point DEV-003C is VERIFIED within the bounded Story composer scope and IDEA-0005 is PARTIAL. Actual merge/head/tree provenance and final-head CI are recorded in the PR; no future merge SHA is assumed here.

## Source audit and dependency choice

[IDEA-0005](../../product/PRD-0006-adventure-save-and-export-management.md), Accepted direction / Latest-draft-wins / Dependencies and constraints, approves debounced SQLite drafts, latest-only recovery, visible failures and no synchronous per-keystroke guarantee. [IDEA-0051](../../product/PRD-0052-browser-persistent-story-database.md) owns Go-only SQLite, isolated adventures and epoch fencing. [B4-D09](../../decisions/ADR-0032-shared-latest-pending-draft-without-tab-locks.md) reinforces shared latest-value semantics. Its manual-correction context and [B4-D08](../../decisions/ADR-0031-discard-stale-pending-manual-drafts.md) do not turn ordinary unsent Story input into a manual world-correction batch. Canonical stale rejection/input retention and unchanged-request recovery remain governed by B3-D05/B3-D02.

Actual source before this child retained input only in memory. DEV-003A/B provide the merged Story loop and independent Fork. Drafts need a separate table and narrow bridge operations but no change to canonical version/order assumptions. Committed Undo requires replacing those append-only assumptions; prose editing additionally needs passage-target drafts and historical confirmation. Temporary editor undo needs an editor lifecycle. Those are later children, so composer recovery is the selected independent increment.

## Affected accepted requirements

These seven stable IDEA-0005 IDs inventory the affected draft obligations, not the complete library IDEA. Each remains scoped to Story composer input; prose-edit/other-mode coverage remains outstanding where applicable. No new whole-row or whole-IDEA certification is inferred.

| ID | Accepted behavior | Implementation / maintained coverage |
| --- | --- | --- |
| IDEA-0005/R01 | Autosave unfinished input after a brief typing pause, separately from canon; empty replacement must not restore cleared input. | 600 ms inactivity debounce; `ComposerDraft`; `draft.test.ts` debounce/empty case; `TestDraftLatestValueIsolationAndReopen`; browser `exerciseDrafts`. |
| IDEA-0005/R02 | Reopening restores only the latest successfully saved draft; unsaved final keystrokes and overwritten values have no recovery guarantee. | Read on mount/safe focus; late reads cannot overwrite newer typing; unit late-restore cases and real browser reload/process-restart comparison. |
| IDEA-0005/R03 | One shared last-successful-write-wins value per target; no draft history, merge, tab branches or exclusive lease. | SQLite upsert; local writes serialize; focus restores latest clean saved input; unit concurrent flush and browser two-tab replacement. Canonical expected-version guards remain unchanged. |
| IDEA-0005/R04 | Unlike targets/adventures stay independent; Fork excludes unfinished drafts. | `(adventure_id,target)` ownership; only `composer_story` supported; unsupported targets reject. SQLite isolation and existing real-browser Fork exclusion. Passage targets/other composer modes remain later. |
| IDEA-0005/R05 | Submission/acceptance remains explicit and atomic; retire accepted source input without clearing a different latest draft or losing data on failed commits. | Await outstanding autosaves before first commit dispatch; consume matching authored text inside the canonical transaction; original receipt replay never consumes again. SQLite rollback/receipt tests and coordinator delayed-save/uncertain-recovery tests. |
| IDEA-0005/R06 | Draft failures are visible; available input and previous canon survive generation/save failure. Do not label unconfirmed writes saved. | Distinct draft loading/unsaved/saving/saved/error status, named retry control; 20,000 Unicode-codepoint budget. Unit malformed/oversize/failure tests; browser lost-response retry, Stop/Retry/Discard and abandoned-proposal input recovery. |
| IDEA-0005/R07 | Drafts remain in the active Go-managed library with technical isolation and stale-library write protection. | Epoch-checked draft transactions; additive **nonspatial** v2→v3 table upgrade, preserving baseline/history/receipts and rollback on upgrade failure. `draft_test.go` epoch/payload/upgrade tests; existing v1 upgrade and origin restrictions remain gates. |

Source owners: [draft controller](../../../frontend/src/lib/draft.ts), [coordinator](../../../frontend/src/lib/coordinator.ts), [workspace](../../../frontend/src/lib/StoryWorkspace.svelte), [SQLite drafts](../../../internal/store/draft.go), [atomic consumption](../../../internal/store/story.go). Coverage owners: [draft unit tests](../../../frontend/tests/unit/draft.test.ts), [coordinator tests](../../../frontend/tests/unit/coordinator/storyTurns.test.ts), [SQLite tests](../../../internal/store/draft_test.go), [browser scenarios](../../../frontend/tests/integration/story/draft.test.mjs), [process restart harness](../../../frontend/tests/integration/support/persistence.mjs). [CI](../../../.github/workflows/verify.yml) owns execution output and temporary captures.

## Boundaries and remaining work

Draft autosave does not save AI candidates, accept story, create events or replay history. It stores one plain-text input value, including paragraph breaks and literal markup; no browser storage copy is authoritative. A different draft saved by another context survives acceptance. Current input is retained after ordinary canonical conflict; saved drafts can be overwritten under the accepted last-wins policy.

Leaving before the debounce or before a successful write can lose final input; no unload-time durability guarantee. Draft recovery does not preserve a provisional response or an uncertain canonical operation across reload. Same-session uncertain saves still recover their original immutable operation. Whole-library restore/directory switching/maintenance workflows, backup, rename, duplicate, delete, other modes, passage editing, temporary undo, committed Undo, nonempty world effects and live providers remain later. Draft table foreign keys prepare ownership without claiming those lifecycle features exist. B9-D12 remains **DEFERRED — NO WORK**.

Parent DEV-003 and original IDEAs remain incomplete. No original note moves to specs/archive. Closure stays in this primary PR, conditional on applicable final-head checks, closure review and confirmed merge. User approval is recorded above; routine closure within this scope requires no second approval. Closing this child launches no next slice.

Atomic requirement evidence is scoped to the source rows; excluded rows and missing verification remain open.
