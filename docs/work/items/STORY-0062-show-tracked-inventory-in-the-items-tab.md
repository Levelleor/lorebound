---
id: STORY-0062
type: story
status: pending
created_at: 2026-12-09
parent: PRD-0030
depends_on:
  - STORY-0061
priority: 3
related: []
---

# Show tracked inventory in the Items tab

## Outcome

Enable the existing Items tab so the player can inspect the items tracked in the current adventure and see who currently holds them. The panel is a read-only view of the accepted item state produced by [STORY-0061](STORY-0061-track-item-pickups-and-handoffs-from-local-story-prose.md).

## Acceptance criteria

1. **See tracked items.** The Items tab works on desktop and mobile and shows one row per tracked item in the current adventure. Open the existing Lantern Archive save and see **Iron Key · Held by Mara**. If a holder’s name can’t be verified from the saved story, show **Holder name unavailable**.
2. **See pickups and handoffs after acceptance.** When you accept Mara picking up the Brass Compass, it appears once under Mara’s custody. Accepting the handoff updates that same row to **Held by Ivo**. Stop, Discard, and an unaccepted Retry leave the displayed inventory as it was.
3. **See changes from Undo and item retry.** Undoing the handoff shows Mara again. A successful item interpretation retry updates the panel once its effects are saved. Reopening shows the same saved inventory, including when the model is offline.
4. **Check the source and understand missing data.** Each placement with a source lets you jump to the accepted passage that established it. The panel distinguishes **No tracked items yet** from **Inventory unavailable** when the saved effects can’t be read.

## Verification plan

Use the [live Qwen suite](../../../frontend/tests/live/README.md) to verify the visible Items tab through pickup, handoff, host restart and Undo. Verify the existing Lantern Archive save, or reproduce it with an accepted STORY-0061 turn that records Mara picking up the Iron Key. Run browser tests for desktop and mobile tab access, source navigation, unresolved holders, empty and unreadable inventory, provisional controls and successful item interpretation retry. Reopen with the model offline and check that saved item placement can still be read. Run the registered verification gates and provide a live review URL for hands-on acceptance.
