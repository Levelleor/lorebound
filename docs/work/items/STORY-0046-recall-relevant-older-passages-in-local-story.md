---
id: STORY-0046
type: story
status: completed
created_at: 2026-11-29
parent: PRD-0024
depends_on:
  - STORY-0045
priority: 3
related: []
---

# Recall relevant older passages in local Story

## Outcome

When the player refers to an earlier incident, let the local Story narrator see a short excerpt from the original accepted passage, even if the passage has been compacted or has fallen out of the prompt. Let the player see where the excerpt came from and whether it reached the model.

This proposal is a bounded slice of [STORY-0005](STORY-0005-lorebook-author-notes-context-budget-and-derived-memory.md) and [PRD-0024](../../product/PRD-0024-episodic-memory-retrieval.md). It builds on [the context budget](STORY-0043-fit-local-story-prompts-to-the-model-context-window.md) and [history compaction](STORY-0045-automatically-summarize-older-accepted-turns-in-local-story.md). It covers local Story Generate and Retry using literal word and phrase matching.

## Acceptance criteria

- **When recall runs.** I can enable Episodic recall per adventure in Story settings. It starts off for new and existing adventures and the choice persists after reload. Once enabled, the Context preview and local Generate or player-initiated Retry search using the words in the input for that action. Blank input yields no excerpt. Recall search runs locally and requires no additional model request.
- **What counts as a match.** Search all current accepted authored and generated prose for whole words from the input, ignoring case and treating punctuation as word boundaries. Favor distinctive phrases that occur in both texts. Multiple uncommon words in the same passage can also qualify. Ignore common words and skip matches supported only by one frequently repeated name. Typing “I look for the glass compass” can recover a passage with “Glass Compass,” even inside a compacted range. Typing “I look for the old navigation tool” yields no excerpt when there is no distinctive overlap. Provisional replies, unsaved edits and other adventures are outside the search.
- **How an excerpt is created.** The full accepted passage remains the saved source. For each planned request, take a short, contiguous quote around the match from the current passage text. Recall quotes are derived on demand and follow the lifetime of the preview or the existing attempt details. They add no separately saved memory entries to the adventure.
- **What fits in the prompt.** Send up to two ranked verbatim excerpts, with a combined cap of 512 estimated input tokens including headings and separators. The excerpts share the existing Accepted history character cap. When room is tight, they can replace older optional history or summaries while preserving required guidance, the current input, recent prose protected by the existing planner, and Lorebook content the prompt would otherwise include. Skip excerpts that duplicate verbatim text already present in the prompt. If capacity is unknown or no useful excerpt fits, proceed normally and show the reason in Context.
- **What the player can inspect.** The Context sidebar shows the planned excerpts, links to their accepted source passages, and explains budget omissions. Generation details captures the exact quote sent with each narration request and the source turn and passage IDs at dispatch. While that attempt's details remain available, they show the captured quote even if the source is later edited or removed. Recall excerpts appear as historical evidence and never update tracked world facts.
- **How recall follows story changes.** A saved edit updates the source text used by the next preview and request. Undo, truncation and Fork reflect exactly the accepted passages retained by the current adventure or branch. Discard a recall plan if its adventure or accepted history changes before dispatch. A cancelled action cannot send a late request.

## Verification plan

- Use a long-story fixture with an old incident beyond the narration window and a compaction summary that omits the detail. Verify literal phrase matches across case and punctuation, multiple uncommon shared words, competing matches, and no excerpt for a frequent name alone, common terms, a paraphrase with no distinctive overlap or blank input. Compare an all-history search with a recent-only baseline for recall, false matches and search latency. Record CPU and memory use, index maintenance cost where applicable, and the estimated prompt cost.
- Exercise exact budget fits, oversized excerpts, Unicode text, duplicate prose, unknown capacity, an exhausted character cap and lower model limits. Verify that the recall budget preserves required sections, protected prose and the Lorebook content selected by the existing planner.
- Use the browser-host gate to compare the next-prompt preview, the actual Generate and Retry payloads, and the recorded attempt. After an excerpt is sent, edit the source to move the compass from beneath the floorboard to a drawer. Verify the next preview and request use the revised passage and the prior attempt still shows the floorboard quote while its details are available. Verify the adventure setting and recall from accepted prose after restart, source navigation, Undo, cuts, Fork isolation and cancellation, including a source change from another tab.
- Run the configured gates with `agentctl verify` and bring the evidence back for owner acceptance.

## Notes

### N001
Implemented local literal recall through the shared Story planner. SQLite format 15 stores the adventure preference and copies it independently on Fork. A transient inverted index is derived from the current accepted snapshot, and dispatch fences the story version. The planner preserves protected recent prose, required text and otherwise-selected Lorebook. Attempt diagnostics capture the exact quote and source per request.

### N002
On a synthetic 5,000-passage corpus, full-history recall found both target incidents and the recent-100 baseline found only the recent incident. Each returned no excerpt on the four negative queries. Cold full indexing took about 26 ms wall time and 48 ms CPU, with about 1.3 MB retained heap. Median warm query time was about 0.08 ms across six queries, compared with about 0.002 ms for the recent-100 baseline. The distant quote with its heading cost 23 estimated prompt tokens. This is a local fixture, with index rebuilds tied to accepted snapshots.

### N003
Focused real Firefox/Go/SQLite checks exercised the recall toggle, mobile keyboard source navigation, Generate and Retry bodies with simulated replies, exact attempt snapshots, a revised quote, a cross-tab stale-dispatch fence, Fork, Undo, truncation and reload. A separate live llama.cpp check with Qwen3-4B-Q4_K_M.gguf at a 4,096-token context used the production request path. The server reported 100 input and 17 output tokens and the response described finding the compass under the floorboard.

### N004
All seven configured agentctl gates passed. The suite ran 171 TypeScript tests, the Go/SQLite migration and policy tests, and the full Firefox browser-host suite with process restart. The browser gate used simulated provider replies and also verified exact persisted recall settings. A separate focused Chromium run passed the full recall flow. The live Qwen3 result is recorded independently.

### N005
The owner authorized submitting and merging the STORY-0046 pull request on 2026-12-01. This story closes when that pull request merges into main.
