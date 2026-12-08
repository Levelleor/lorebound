---
id: STORY-0036
type: story
status: pending
parent: PRD-0011
depends_on:
- STORY-0030
priority: 3
related:
- PRD-0011
- STORY-0005
- STORY-0008
- STORY-0009
blocked: true
blocked_reason: Local Story already has global and adventure author notes, context budgeting,
  and omission inspection. Remaining integration depends on scene-scoped notes,
  scenario-template directions, and the applicable future narration modes.
---

# Narration guidance: remaining context and mode integration

## Outcome

Track this open gap without changing the merged status of the bounded slice.

[Pinned source INC-005](https://github.com/Levelleor/lorebound/blob/84f151c8cdee3178cf6fc123eb7ca7614be4a28e/planning/development/INCOMPLETE-FEATURES.md)

## Scope and boundaries

| Field | Detail |
| --- | --- |
| Status / gap | **OPEN — integration**; DEV-004G has approved conditional closure in [PR #27](https://github.com/Levelleor/lorebound/pull/27); this integration gap stays open after confirmed checked merge. |
| Implemented | Local Story Generate/Retry uses current adventure style and instructions, persistent global and per-adventure author notes, context budgeting, and omission inspection. Fork copies the current adventure settings independently. [Adventure notes](STORY-0039-per-adventure-author-notes-in-story-narration-guidance.md), [global notes](STORY-0053-use-global-author-notes-in-local-story-narration.md), [context preview](STORY-0042-preview-the-next-story-prompt-in-the-context-sidebar.md), [context budgeting](STORY-0043-fit-local-story-prompts-to-the-model-context-window.md). |
| Unfinished | Scene-scoped author notes, scenario-template starting directions, and guidance integration for future narration modes remain open. |
| Practical effect | The notes and style settings guide future local Story requests. Players can inspect which sections fit the context budget. Model adherence remains best-effort. |
| Source / evidence | [DEV-004G requirements/limits](STORY-0030-current-adventure-narration-settings.md); [prompt assembly](../../../frontend/src/lib/narration.ts); [composer settings shelf](../../../frontend/src/lib/NarrationSettings.svelte); [browser contracts](../../../frontend/tests/integration/context/narration/settings.test.mjs). The primary PR owns current CI/actual-capture readiness and user-review disposition. |
| Resolution | Integrate applicable scene notes and template directions in a predictable order as their owning slices ship. Verify omission reporting and future-only behavior in each supported narration mode. |
| Dependencies / boundary | Scene-note applicability, scenario-template support, and the relevant future narration mode slices. [Narration requirements](../../product/PRD-0011-narration-style-and-perspective-controls.md), [author-note requirements](../../product/PRD-0026-author-notes-and-persistent-story-instructions.md). |
