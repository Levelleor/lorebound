---
id: STORY-0051
type: story
status: completed
created_at: 2026-12-02
parent: PRD-0005
depends_on:
  - STORY-0015
  - STORY-0018
  - STORY-0019
  - STORY-0020
priority: 3
related: []
---

# Combine accepted passage actions into one icon row

## Outcome

Place Edit, Fork and Undo together where their story boundaries meet and make their presentation consistent.

## Acceptance criteria

- Each accepted passage offers an icon-only Edit button. The last passage of each turn shares that row with Fork, and the latest turn also offers Undo there.
- Give every action the same button sizing, visible focus style, an accessible name and a native tooltip. Preserve the current edit, fork, confirmation and recovery behavior, including turns with only an authored passage.

## Verification plan

Extend existing browser scenarios to check action placement, sizing, titles and availability with two-passage and authored-only turns. Run all configured gates and check the updated demo.

## Notes

### N001
Edit, Fork and Undo use matching icon buttons with accessible names and native hover titles. Fork sits alongside the final passage’s Edit action and Undo appears in the same row for the latest turn. The first browser run identified an assertion tied to the previous Fork placement. The updated assertion checks that Fork is inside the final passage and follows its prose. All six other gates passed and the browser-host gate passed on rerun, including the authored-only, Fork recovery and Undo confirmation cases. The live demo was refreshed and visually checked in Firefox at desktop Dark and phone Bright widths.

### N002
The owner accepted the demo and authorized merging this story with the other Context and passage-action fixes after GitHub Verify passes. This story closes on merge.
