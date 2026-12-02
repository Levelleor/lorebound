---
id: STORY-0050
type: story
status: completed
created_at: 2026-12-02
parent: PRD-0024
depends_on:
  - STORY-0046
priority: 3
related: []
---

# Align the Episodic recall checkbox and color its prompt segment

## Outcome

Keep the Episodic recall setting readable and show the contribution of selected recall excerpts in the Next prompt bar.

## Acceptance criteria

- The native checkbox sits beside its clickable label in Story settings on desktop and on narrow screens.
- When Episodic recall contributes text, its bar segment and legend swatch share a visible, distinct color in Dark and Bright.

## Verification plan

Extend the existing episodic recall browser scenario to check alignment, label activation and the rendered swatch and segment. Run the configured gates and check the rebuilt demo.

## Notes

### N001
Scoped the checkbox to native 14px sizing and aligned it beside its clickable label. The recall bar and legend share a violet section token. All seven configured gates passed. The Firefox scenario verified label activation, alignment and matching rendered colors at desktop Dark and mobile Bright widths. The seeded demo was refreshed and both fixes were also checked in an isolated Firefox session with a temporary matching recall draft.

### N002
The owner accepted the demo and authorized merging this story with the other Context and passage-action fixes after GitHub Verify passes. This story closes on merge.
