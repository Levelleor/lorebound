---
id: STORY-0056
type: story
status: deferred
deferred_reason: The owner does not need this investigation right now.
created_at: 2026-12-06
parent: PRD-0025
depends_on:
  - STORY-0043
priority: 3
related:
  - STORY-0005
---

# Check local Story token estimates against llama.cpp

## Outcome

Measure how closely the Context sidebar estimate matches the input token count reported by llama.cpp for the same local Story request. This investigation follows [STORY-0043](STORY-0043-fit-local-story-prompts-to-the-model-context-window.md) under [STORY-0005](STORY-0005-lorebook-author-notes-context-budget-and-derived-memory.md). The deliverable is a short findings note.

## Acceptance criteria

Draft criteria for future review.

- Compare the Context sidebar estimate with the server-reported input count for a short prompt, a prompt with substantial accepted history, and one near the configured input budget.
- Record the model, server version, context window and reply allowance. Note any differences between the previewed prompt and the transmitted request before comparing counts.
- Record the token difference for each comparable request and whether it affected the budget decision. Mark missing provider counts as unavailable.

## Verification plan

If resumed, use a live llama.cpp server with the repository-specified Qwen model and a disposable Story adventure. Capture the preview estimate, transmitted request and provider-reported count or overflow details for each case.
