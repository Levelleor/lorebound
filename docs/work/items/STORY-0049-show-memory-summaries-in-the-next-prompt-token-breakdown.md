---
id: STORY-0049
type: story
status: completed
created_at: 2026-12-02
parent: PRD-0025
depends_on:
  - STORY-0042
  - STORY-0045
priority: 3
related: []
---

# Show accepted story history in the next-prompt token breakdown

## Outcome

Show the estimated input cost of selected accepted story history in one row. This updates the breakdown from [STORY-0042](STORY-0042-preview-the-next-story-prompt-in-the-context-sidebar.md) in a bounded follow-up to [STORY-0005](STORY-0005-lorebook-author-notes-context-budget-and-derived-memory.md).

## Acceptance criteria

- Show one History row and chart segment for selected verbatim prose and compacted summaries.
- Estimate the rendered history section as a whole and count only the text selected by the planner.
- Keep the section counts additive and preserve the existing total estimate and history budget. Keep summary text and source links available under Story compaction.

## Verification plan

- Check mixed, summary-only and omitted summary selections, including Unicode and rounding boundaries.
- Extend the existing browser compaction scenario to compare the History row with the subsequent request and check the summary’s source links. Run the configured agentctl gates.

## Notes

### N001
The Context preview uses the final selected history parts for the Memory summaries row. For mixed history, summary text and its preceding separators when present contribute to the summary estimate, and the balance of the existing rounded history estimate is attributed to Recent story. When the prompt contains summaries only, the history heading is counted with them. The prompt planner and request serialization are unaffected. All seven agentctl gates passed outside the restricted sandbox after reproducing an EPERM subprocess error inside it. The passing run covered 177 TypeScript unit tests and 35 browser integration tests. The Firefox compaction scenario compared the separate counts with the actual locally dispatched request using a simulated model response.

### N002
During demo review, the owner asked to combine accepted prose and compacted summaries as one History category because both represent what happened in the story. The revised criteria reflect this decision and supersede the original separate-row design recorded in N001.

### N003
The revised Context preview labels the planner’s combined accepted prose and compaction text as History. The single row and chart segment use the existing rendered history estimate. All seven configured gates passed, including 177 TypeScript unit tests and 35 browser integration tests. The compaction scenario compares History with the dispatched prompt and checks the selected summary’s source link. The seeded demo was refreshed and checked in Firefox at 1440px and 390px.

### N004
The owner accepted the demo and authorized merging this story with the other Context and passage-action fixes after GitHub Verify passes. This story closes on merge.
