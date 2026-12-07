---
id: STORY-0055
type: story
status: deferred
deferred_reason: Revisit manual recall when a concrete need arises to include an older passage that automatic recall misses.
created_at: 2026-12-05
parent: PRD-0024
depends_on:
  - STORY-0046
priority: 3
related: []
---

# Manually recall an older passage for the next local Story turn

## Outcome

Let the player select one older accepted passage for the next local Story narration request, even when their input does not match it. For example, the player can recall where a compass was hidden before writing “I go back for it.”

This is a follow-up to [automatic episodic recall](STORY-0046-recall-relevant-older-passages-in-local-story.md) under [STORY-0005](STORY-0005-lorebook-author-notes-context-budget-and-derived-memory.md). It shares the prompt-budget concern in [STORY-0054](STORY-0054-prioritize-automatic-lorebook-matches-in-local-story.md). The player selects a specific passage for an upcoming turn here, while STORY-0054 covers saved priorities for automatic Lorebook matches.

### Deferral

Deferred at the owner’s direction.

## Acceptance criteria

These acceptance criteria are a draft. The owner has not accepted them yet.

- The player can select one older accepted passage for the next local Story narration request and change or clear the selection before generating.
- The Context preview identifies the selected passage and shows whether it fits within the prompt budget, with an explanation if it will be omitted.
- Generation details shows what passage text, if any, was actually sent. Only text from current accepted history is eligible.

Decide during acceptance review when the selection clears and how player-initiated Retry handles it.

## Verification plan

If scheduled, verify that a selected older passage can appear in a captured local narration request even when the current input has no matching keywords. Compare the Context preview and Generation details with the actual request when the passage fits, exceeds the budget, or is removed from accepted history before dispatch.
