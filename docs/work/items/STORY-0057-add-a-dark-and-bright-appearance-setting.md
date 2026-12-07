---
id: STORY-0057
type: story
status: deferred
deferred_reason: The Dark and Bright appearance setting is optional for the initial production release.
created_at: 2026-12-06
parent: PRD-0063
depends_on: []
priority: 3
related:
  - STORY-0037
---

# Add a Dark and Bright appearance setting

## Outcome

Let players choose between the existing Dark and Bright palettes from an appearance control. This is a bounded follow-up to [STORY-0037](STORY-0037-command-citadel-design-alignment-remaining-surfaces.md).

## Acceptance criteria

Draft criteria for future review.

- Dark is the default. The appearance control is available from the library and Story workspace. It shows the active palette and works by keyboard.
- Selecting Dark or Bright applies that palette immediately across the library and Story workspace.
- The browser remembers the selected palette after reload as a UI preference independent of adventure history.

## Verification plan

If resumed, verify both palettes by switching through the visible control with a keyboard, navigating between the library and a Story, and reloading. Review text legibility, focus visibility and layout at the widths in the [visual contract](../../decisions/ADR-0122-command-citadel-visual-and-interaction-direction.md).
