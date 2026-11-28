---
id: STORY-0043
type: story
status: completed
created_at: 2026-11-28
parent: PRD-0025
depends_on:
  - STORY-0042
priority: 3
related: []
---

# Fit local Story prompts to the model context window

## Outcome

Use the selected local model profile’s context window and reply allowance to decide how much Story context to send. Recover from a measured context overflow with one shorter request when enough older prose can be trimmed. Show players what was trimmed or skipped and why in the preview and the attempt details.

This is a bounded slice of [STORY-0005](STORY-0005-lorebook-author-notes-context-budget-and-derived-memory.md) and builds on the [character limits](STORY-0041-character-limits-and-presets-for-story-context.md) and [Context sidebar preview](STORY-0042-preview-the-next-story-prompt-in-the-context-sidebar.md). It uses the existing local token estimates and applies to local Story Generate and Retry.

## Acceptance criteria

- For local Story Generate and Retry, use the selected profile's saved context window and subtract any saved reply allowance to calculate the estimated input budget. Apply the existing per-section character limits first. If the reply allowance is unknown, use the full known window for the input comparison and label the allowance unknown. With an unknown context window, keep the existing character-based selection and show that the window is unknown.
- Keep the system instructions, narration style, author notes and player input in full after character-limit validation. Use the remaining budget for recent accepted prose first, trimming from the oldest end, then consider manually included Lorebook entries in their existing order. Include whole entries and continue considering later entries when one is too large. Keep saved prose and Lorebook selections intact and honor explicit exclusions.
- If the required sections alone are estimated to exceed the input budget, warn with the estimated size and available budget and allow the request after character-limit validation. Keep estimated counts and unmeasured provider overhead visible.
- Retry automatically at most once per Generate or Retry action, after an explicit server context-overflow rejection before any prose arrives. Require a server-reported prompt token count and an applicable context limit that together establish the overage. Account for the reply allowance once when deriving the input budget. A generic overflow error or a count reported only as a lower bound leaves the overage unknown.
- For that retry, estimate the amount to remove from the oldest end of the history already sent. Target the reported overage plus 5% of the input budget, rounded up. For an 8,800-token prompt and an 8,000-token input budget, remove about 1,200 estimated tokens of older prose. Keep the same model, required sections and Lorebook content as the first request. If there is too little history to meet the trimming target, the server gives too little information to calculate it, or the retry fails, show what happened and preserve the draft. Stop cancels the active request and prevents any later dispatch. A successful reply remains provisional until the player accepts it.
- Use the same budgeting logic for the next-prompt preview and the first request. The Context sidebar shows the estimated input and explains whether a character limit or the token budget caused each trim or omission. Generation details records the content sent for each request, the reported overflow numbers when available, and what changed on the retry. Subsequent edits preserve that record.

## Verification plan

- Verify that optional content is retained when it fits. Cover the exact-fit boundary, oldest-first history trimming, whole-entry Lorebook selection with a later entry that fits, and explicit exclusions. Check the order of character and estimated token limits.
- Cover a known window with and without a reply allowance, an unknown window, and Generate and Retry using the latest saved profile. Verify that an estimated overflow of required content warns and preserves that content in the first request.
- Exercise a measured overflow with enough history to trim. Verify the retry uses the reported overage plus the 5% buffer, keeps the same model and other prompt sections, and produces at most two provider requests for the action. Verify a generic overflow, a lower-bound count, insufficient history, cancellation, a failure after output starts, and a failed retry. Each ends without a further request and preserves the player's input.
- In the browser-host gate, compare the Context preview and Generation details with captured local provider requests. Check that the UI reports character and token omissions and retry outcomes accurately, and preserves the attempt record after later edits. Run `agentctl verify` before marking implementation complete.

## Notes

### N001
Owner approved one automatic retry for a reported context overflow when the server provides enough token information to calculate the overage and older story history can cover the trim target. Use the overage plus 5% of the input budget and preserve the required sections. The story is ready to claim.

### N002
The first dispatch and live sidebar use the same character-then-token prompt builder. Recovery uses exact llama.cpp overflow fields or recognized vLLM count messages. Generic and lower-bound count errors produce no retry. Generation details retains the actual request messages in the workspace session. A focused Chromium/Go/SQLite run with simulated provider replies verified token omissions, measured recovery, cross-tab settings, and unchanged canon and draft.

### N003
All seven configured agentctl verification gates passed on the final implementation. The suite includes 164 TypeScript tests, the Go/SQLite checks, and the browser-host gate with exact restart persistence. Focused Firefox and Chromium checks exercised both request snapshots, the bounded retry and responsive Context layouts. Browser provider replies were simulated.

### N004
The owner accepted the verified implementation and asked to merge it into main on 2026-11-28. The story closes on merge of its primary pull request.
