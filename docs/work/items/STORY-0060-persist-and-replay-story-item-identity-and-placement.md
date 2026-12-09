---
id: STORY-0060
type: story
status: completed
created_at: 2026-12-08
parent: PRD-0040
depends_on:
  - STORY-0013
priority: 3
related: []
---

# Persist and replay Story item identity and placement

## Outcome

Deliver the first supported core Story effects for the inventory system. This advances [STORY-0034](STORY-0034-story-turns-tracked-world-effects-remain-unsupported.md) and [STORY-0006](STORY-0006-universal-characters-playing-as-status-anatomy-items-and-equipme.md) using the existing atomic Story turn path.

## Acceptance criteria

- The ordinary Story append path accepts supported versioned item name and placement assertions with stable item identity, ordered event identity and valid source-passage provenance. Commit saves prose and effects together, with the existing version, epoch and receipt protections.
- Replay derives one current placement per item. Later placement wins, even when the first surviving record is a placement assertion. Unknown and explicitly unplaced remain distinct. Character, location and container references carry stable IDs.
- Reopening and Fork reconstruct current item facts from the appropriate history. Keep Later Turns preserves recorded effects. Delete All After Point and Undo remove only effects at their existing passage or turn boundaries.
- Existing zero-effect adventures stay usable. Unsupported or malformed core effects preserve readable prose and block canonical writes. Automatic interpretation, player-facing inventory controls, equipment and spatial features are separate delivery work.

## Verification plan

Exercise real SQLite commit, idempotent recovery, reopen, edit boundaries, Undo and independent Fork with supported events. Verify TypeScript replay, sparse and explicit placement states, and fail-closed behavior for malformed or unsupported effects. Run the registered verification gates.

## Notes

### N001
The existing turn event array supports the first typed inventory assertions without a database format migration. A recorded placement can stand on its own as a sparse item. Browser replay and Go commit validation enforce source-passage and event order, and truncation drops the removed passages’ effects. Normal generation still emits empty batches until grounded interpretation is integrated.

### N002
All seven registered verification gates passed locally. Real SQLite coverage checks rollback, receipt replay, reopen, Undo, truncation and independent Fork. The Firefox case seeds supported effects through the real commit service, uses the normal passage editor, and verifies persisted state after restart.

### N003
The [opt-in live suite](../../../frontend/tests/live/README.md) ran against a fresh build in Firefox with llama.cpp build 12359 and Qwen3-4B-Q4_K_M.gguf. Lorebound accepted and reopened actual compass pickup and observatory arrival continuations. Both turns saved zero world effects. The inventory assertion found no compass, and the map assertion found no map control. The live command is outside the registered CI gates.
