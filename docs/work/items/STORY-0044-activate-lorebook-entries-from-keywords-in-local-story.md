---
id: STORY-0044
type: story
status: completed
created_at: 2026-11-28
parent: PRD-0022
depends_on:
  - STORY-0040
  - STORY-0043
priority: 3
related: []
---

# Activate Lorebook entries from keywords in local Story

## Outcome

When the player input or accepted prose contains a configured name or phrase in local Story, consider the relevant lore for the prompt. Give the player explicit control over each entry and show which trigger matched and whether the lore was sent in the request.

This is a bounded slice of [STORY-0005](STORY-0005-lorebook-author-notes-context-budget-and-derived-memory.md) under [Conditional Lorebook Activation](../../product/PRD-0022-conditional-lorebook-activation.md). The first slice covers keyword and alias matching. Location and world-state rules, compound and chained rules, and semantic retrieval are outside this slice.

## Acceptance criteria

- In the Lorebook drawer, I can save an entry as **Include**, **Automatic** or **Exclude**. Include makes the entry eligible every time, Automatic requires a match, and Exclude keeps the entry out. Existing checked entries remain Include. Existing unchecked entries and new entries start Excluded. Changes take effect when explicitly saved, survive reload and process restart, and Fork copies them independently.
- I can configure one or more literal words or phrases as triggers or aliases on an Automatic entry. Any one match is sufficient. Matching ignores case, treats repeated whitespace in a phrase as a single space, and recognizes word boundaries. For example, a trigger for “ash” matches “Ash!” and skips “ashore.” The app sends the Lorebook entry text and keeps trigger configuration and explanations in the app.
- Match against the current player input and the full text of the latest accepted passage in the current adventure, evaluated before prompt trimming. Only those sources can trigger a match. An older accepted passage, a provisional reply, and text in another Lorebook entry cannot activate lore. Each local Generate or player-initiated Retry reads the latest saved rules, including edits from another tab. The measured-overflow recovery request retains the first request's lore and match snapshot.
- Keep the current preference for recent accepted prose. Within the Lorebook budget, manual includes are considered first, followed by automatic matches, in saved Lorebook order within each group. Entries stay whole under the existing character and estimated token limits. A candidate that exceeds its available limit is reported and later candidates continue to be considered. Explicit exclusions stay out even when their saved terms match.
- The Context preview and Generate/Retry use the same activation and budgeting rules. The preview identifies the matching term and its source and shows whether the entry is expected to fit. An excluded entry with a match is shown as excluded. Generation details retains the result for that attempt, including what was actually sent and why a matching or manually included entry did not make it into the request. Later edits leave the attempt record intact. A failed or cancelled rules read preserves the player's draft and prevents provider dispatch.
- Saving triggers and activation modes changes future prompt selection only. Accepted passages, world state and drafts retain their existing save and commit behavior. The controls and match explanations are available by keyboard.

## Verification plan

- Exercise whole-word and phrase matching, case and whitespace, unconfigured aliases, current and older accepted prose, all three modes, and persistence across upgrade and independent Fork.
- Use a simulated local provider behind the browser-host gate to compare Context preview, request payload and Generation details. Cover a manual include without a match, an automatic match, an excluded match, a budget omission and a later entry that fits. Check cross-tab changes on player Retry and stable lore on automatic overflow recovery.
- Run `agentctl verify` before marking the eventual implementation complete.

## Notes

### N001
Owner approved the keyword activation slice as proposed, including current input plus latest accepted passage, manual includes before automatic matches in Lorebook order, and saving trigger terms when an entry is switched to Exclude.

### N002
Database format 13 preserves existing Include and Exclude choices in saved order and stores activation modes and literal trigger terms. The Context preview and request builder share match and budget results. Focused Chromium verified exclusion and reactivation, cross-tab Retry freshness, and matched lore surviving an automatic overflow retry after the trigger phrase was trimmed from the request.

### N003
All seven configured agentctl verify gates passed on the final implementation, including 166 TypeScript tests, Go/SQLite migration and independent Fork checks, the full browser-host suite, and exact process-restart persistence. Browser narration used simulated provider replies. A focused Chromium run also passed.

### N004
The owner accepted the verified implementation and requested integration and closure on 2026-11-28. This story closes when its primary pull request merges into main.
