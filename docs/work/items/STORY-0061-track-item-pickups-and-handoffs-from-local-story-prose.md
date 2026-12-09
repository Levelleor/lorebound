---
id: STORY-0061
type: story
status: completed
created_at: 2026-12-09
parent: PRD-0046
depends_on:
  - STORY-0060
priority: 3
related: []
---

# Track item pickups and handoffs from local Story prose

## Outcome

Turn clear pickups and handoffs in local Story prose into saved item facts through the existing item event path. This advances [Story world effects](STORY-0034-story-turns-tracked-world-effects-remain-unsupported.md) and [character and inventory integration](STORY-0006-universal-characters-playing-as-status-anatomy-items-and-equipme.md). The deliverable is verified saved item state. The inventory view, map, equipment and item facts in the narration prompt are follow-up work.

## Acceptance criteria

Approved by the owner with the latest-message retry behavior below.

1. **Record a pickup.** If accepted authored text or a generated continuation establishes that Mara picks up the Brass Compass, save one item named Brass Compass with Mara as the holder. Use stable item and character references based on the accepted text.
2. **Record a handoff.** If a later accepted turn clearly establishes that Mara hands the same compass to Ivo, update its holder to Ivo. Reopening preserves the placement. Undoing the handoff restores Mara as the holder.
3. **Skip uncertain facts.** Intent, an unfinished attempt, a mention, or an ambiguous reference does not establish a new item or holder. Continue saving the prose and any other grounded facts. Ambiguity by itself produces no retry icon.
4. **Keep item changes provisional until acceptance.** Stop and Discard leave saved item state alone. Story Retry replaces the previous proposal and its item facts. Accept turn saves the prose and any successfully interpreted facts together.
5. **Offer item interpretation retry on the latest accepted message.** If item interpretation fails, the player can still accept the prose. While the affected message is the latest accepted message, show an icon in its action row with an accessible label or tooltip such as “Couldn't identify the items in this message. Click to retry.” Activating it retries item interpretation for that message. A successful retry saves the grounded item changes against that same message and clears the icon. A failed retry leaves the icon available while the message is still latest.
6. **Forget failures as the player moves on.** A newer accepted message removes the icon and discards the older failure. A retry that finishes after its message is no longer current cannot apply changes. Keep the failure and retry state in the current workspace session. Reloading discards it, and Undo does not bring back a discarded icon. The database stores committed item changes and their source, without interpretation failures or pending retries.

## Verification plan

Run the normal Story workflow in the opt-in [live Qwen suite](../../../frontend/tests/live/README.md) with Qwen3-4B-Q4_K_M.gguf and a disposable library. Verify the recorded pickup and handoff after a restart, and verify Undo restores the earlier holder. Use deterministic tests for unsupported or ambiguous claims, Stop, Discard, replacement on Retry, the error icon, successful retry, repeated failure, reload, and a newer message arriving before a retry completes. Check persisted data for item changes without persisted interpretation error or retry state. Keep the live model suite outside CI.

## Notes

### N001
Local Story uses the selected model for a second browser-side request over numbered sentences in the authored and generated passages. Lorebound checks the item phrase and named recipient against the cited sentence, resolves only unique known item names or suffix references, and assigns stable name-derived holder IDs. Committed effects retain their source passage. Retry writes use the normal SQLite receipt path and require the affected turn and version to still be current. Interpretation failures remain in the workspace.

### N002
The opt-in Firefox suite passed both cases on llama.cpp build 12359 with Qwen3-4B-Q4_K_M.gguf in CPU mode at 8,192 tokens. Qwen discovered the generated Brass Compass pickup by Mara, interpreted the authored handoff to Ivo against the same item, and found the authored Ivory Token pickup while skipping a key mention and plan and a failed attempt to take a seal. The handoff survived a host restart and Undo restored Mara after a second restart. The existing Items panel and map probes are available in frontend/tests/live/world-ui.test.mjs for their follow-up stories.

### N003
Both live Qwen cases passed again on the final build. Task completion passed all seven registered gates, including the browser tests for Stop, Discard, replacement on Story Retry, item retry success and failure, reload, and a newer turn arriving during a retry. SQLite tests cover the latest-turn fence, source validation, atomic rollback, and receipt replay.

### N004
The owner authorized closure and merge after CI passes. The approved read-only Items tab is recorded as [STORY-0062](STORY-0062-show-tracked-inventory-in-the-items-tab.md).
