---
id: STORY-0053
type: story
status: completed
created_at: 2026-12-02
parent: PRD-0026
depends_on:
  - STORY-0039
  - STORY-0043
priority: 3
related:
  - STORY-0005
  - PRD-0025
---

# Use global author notes in local Story narration

## Outcome

Give players one saved global author note that applies across adventures in the current library. For example, save “Use short paragraphs” once, then add “Keep the narrator in first person” in a particular adventure. A local Story request for that adventure includes both notes and shows their scopes in Generation details.

This follows [per-adventure author notes](STORY-0039-per-adventure-author-notes-in-story-narration-guidance.md) as a bounded slice of [STORY-0005](STORY-0005-lorebook-author-notes-context-budget-and-derived-memory.md) and [PRD-0026](../../product/PRD-0026-author-notes-and-persistent-story-instructions.md), with prompt budgeting and inspection governed by [PRD-0025](../../product/PRD-0025-token-budgeted-context-builder-and-inspector.md). The scope is local Story narration and its next-prompt preview.

## Acceptance criteria

1. **Edit, save and clear.** A library-wide “Global author notes” editor is available from the library and while an adventure is open. Saving or clearing it updates one shared value in the local library. It starts empty, survives reload and app restart, and has the same 4,000 Unicode code point save limit as adventure notes. A failed save explains the problem and keeps the edit available.
2. **Include both applicable notes in full.** Local Story Generate and Retry use the latest saved global and per-adventure author notes, including a save made in another tab before the attempt. Every request in that attempt, including an automatic context-overflow retry, includes the same full text for each nonblank note. The prompt places the existing narration style first, then the global note, then the note for this adventure, in separately labelled sections before accepted history. Blank scopes contribute zero prompt text. The order applies even when the notes give conflicting creative directions.
3. **Keep each scope independent.** Saving or clearing either field leaves the other field, narration style, drafts, accepted prose and world state intact. A new adventure starts with an empty adventure note and uses the shared global note. A fork keeps the existing adventure-note copy behavior and uses the same shared global note as its source adventure.
4. **Budget both notes as required prompt content.** The next-prompt Context preview counts both labelled sections toward the existing shared Author notes character limit and the prompt token estimate. The builder reserves room for both full notes before fitting optional history and other context. If the combined notes exceed the configured character limit, Lorebound explains the limit, preserves the player's input and blocks the entire request. Any context-window warning distinguishes a local token estimate from a provider-reported overflow.
5. **Show the request outcome.** Generation details show the full text sent for each applicable scope and identify blank scopes. If the character limit blocks generation, explain the limit and mark the entire request as unsent. If the provider rejects a request for context overflow, retain the request and show the rejection. Editing notes later leaves the recorded attempt intact.

## Verification plan

- Use the existing Go/SQLite gate to cover empty defaults, validation, clearing, reopen, upgrade with existing adventure notes and Fork isolation.
- Use the existing TypeScript unit gate to cover prompt order, blank scopes, combined character and token accounting, and blocked and dispatched diagnostics. Exercise optional context trimming and automatic context-overflow retry with both full notes retained in the request.
- Use the existing browser host gate with a disposable library and a simulated local provider. Save the global note once, generate in two adventures, inspect both the request body and Generation details, then change the global note and Retry. Exercise reload, a save in another tab, and the combined character limit preserving the composer. Confirm the preview counts both sections and the inspector retains the original attempt after edits.
- Run the registered `agentctl verify` gates for implementation.

## Notes

### N001
The owner approved the acceptance criteria on 2026-12-02 and authorized implementation. Both applicable saved notes are required in full on every dispatched request, including overflow retries. The configured combined character limit blocks the entire request and preserves the player's input.

### N002
Implemented the library-wide editor and Go/SQLite format 16 migration. Local Story reads both saved notes per attempt. The Context preview counts both as required text and Generation details identifies the dispatched notes or blocked request. All seven agentctl verify gates passed, including 177 TypeScript tests and 36 browser cases. The global-notes case used a real browser, Wails host and disposable SQLite library with simulated provider replies. It covered cross-tab preview and Retry, combined character limit, retained input, keyboard dismissal at 390 px and restart persistence. The measured-overflow unit test confirms that both full notes survive automatic retry.

### N003
The owner authorized closing this story and merging its feature PR once the GitHub quality gates pass. This story closes on merge.
