---
id: STORY-0052
type: story
status: completed
created_at: 2026-12-02
parent: PRD-0025
depends_on:
  - STORY-0042
  - STORY-0046
priority: 3
related: []
---

# Keep the Context preview steady during refreshes

## Outcome

Keep the rendered Next prompt chart visible while current prompt data updates.

## Acceptance criteria

- Returning focus to an unchanged adventure leaves the Context preview as it was and makes no Context-specific settings reads.
- Changing Episodic recall refreshes its preview in place. When guidance is reloaded after a save, keep the last loaded chart visible until the replacement is ready.
- Preserve initial loading feedback, cross-tab updates and the existing story freshness checks.

## Verification plan

Exercise unchanged focus, a delayed recall save and delayed guidance loading in the existing browser scenarios. Run the configured checks and refresh the demo.

## Notes

### N001
Removed the Context window-focus listener and reused the same prompt history inputs across reads of an unchanged story version. Recall notifications refresh only recall settings. The mounted chart uses the last loaded guidance until new guidance is ready. Existing story freshness checks and cross-tab notifications remain available. All seven gates passed. Browser regressions exercised unchanged focus without prompt reads, a delayed recall save, a remote recall change and delayed guidance with the chart still mounted. The refreshed demo also passed the focus and delayed recall scenario in an isolated browser.

### N002
The owner accepted the demo and authorized merging this story with the other Context and passage-action fixes after GitHub Verify passes. This story closes on merge.
