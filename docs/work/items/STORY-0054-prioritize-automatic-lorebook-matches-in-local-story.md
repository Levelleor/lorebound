---
id: STORY-0054
type: story
status: deferred
created_at: 2026-12-04
parent: PRD-0022
depends_on:
  - STORY-0044
priority: 3
related:
  - STORY-0005
---

# Prioritize automatic Lorebook matches in local Story

## Outcome

When several Automatic entries match and the prompt budget cannot fit them all, let the player choose which entries are considered first. This is a candidate follow-up to [STORY-0044](STORY-0044-activate-lorebook-entries-from-keywords-in-local-story.md) under [STORY-0005](STORY-0005-lorebook-author-notes-context-budget-and-derived-memory.md).

### Deferral

Deferred at the owner's direction because configurable Lorebook priority was deemed unnecessary at this time.

## Acceptance criteria

These criteria are a draft for future review.

- An Automatic Lorebook entry can be saved with Normal or High priority. Existing and new entries default to Normal. Saved priority survives reopening the adventure and is copied independently on Fork.
- For local Story Generate and player-initiated Retry, manual Include entries are considered first. Among matching Automatic entries, High comes before Normal. Entries with equal priority follow saved Lorebook order. Automatic entries still require a trigger match, and explicit Exclude entries stay out.
- Entries must fit whole within the existing character and estimated token limits. If a candidate does not fit, the builder considers later candidates. The Context preview shows priority and the expected inclusion or omission reason. Generation details records priority and what was actually sent.

## Verification plan

If scheduled, verify priority persistence and Fork independence, saved-order ties, manual inclusion and exclusion, and a High entry that is too large while a later entry fits. Compare the Context preview, captured local request and Generation details for Generate and Retry.
