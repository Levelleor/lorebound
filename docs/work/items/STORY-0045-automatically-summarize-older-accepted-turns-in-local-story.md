---
id: STORY-0045
type: story
status: completed
accepted_at: 2026-11-29
created_at: 2026-11-28
parent: PRD-0023
depends_on:
  - STORY-0043
  - STORY-0020
priority: 3
related:
  - PRD-0025
  - STORY-0033
  - STORY-0044
---

# Automatically summarize older accepted turns in local Story

## Outcome

Keep recent accepted Story prose in the narration prompt and compact older prose into persistent summaries as the story grows. Use the saved narration model for a dedicated compaction request. Show the player the model's usable context budget, which source ranges were compacted, and what the narrator received. This delivers a slice of [Automatic Long-Term Story Summaries](../../product/PRD-0023-automatic-long-term-story-summaries.md) and the [Context Builder](../../product/PRD-0025-token-budgeted-context-builder-and-inspector.md) under [STORY-0005](STORY-0005-lorebook-author-notes-context-budget-and-derived-memory.md).

This story covers the existing Story model paths, a DeepSeek V4.1 Flash reference preset and usage fixtures, and chronological summary inclusion. Live authenticated cloud connections and relevance-based memory retrieval have their own requirements. [Connection profiles](STORY-0033-connection-profiles-broader-provider-and-credential-support.md) · [Cloud connectors](../../product/PRD-0013-cloud-llm-provider-connectors.md) · [Episodic retrieval](../../product/PRD-0024-episodic-memory-retrieval.md)

## Acceptance criteria

### Settings and context capacity

- In Models → Story context, I can edit the protected recent history, raw compaction chunk size, merge chunk size, and each target retained percentage. Values persist on the saved model profile. I can apply a preset explicitly and the preview shows the effective values, including any smaller range imposed by the active budget. Saving settings or switching models affects future jobs. Existing valid compactions outside the protected range remain reusable.

  | Setting | General starting values | DeepSeek V4.1 Flash reference |
  | --- | ---: | ---: |
  | Protected recent history | 30,558 characters | 30,558 characters |
  | Raw chunk target | 23,150 characters | 42,000 characters |
  | Raw target retained | 20% | 20% |
  | Merge threshold | 18,520 summary characters | 33,600 summary characters |
  | Merge target retained | 50% | 50% |

  Each merge threshold is equivalent to four first-level summaries at the preset raw chunk size and retained percentage. Eligibility uses the actual saved summary sizes.

- Use the effective context limit of the selected model and endpoint. Read reliable, model-matched metadata when the adapter exposes it, such as the loaded context length in Ollama. A saved manual limit supplies the capacity when discovery is unavailable and can lower a discovered limit. A smaller confirmed request or serving limit takes precedence over a catalog or training maximum. Display the capacity and its source. A trusted overflow response can establish a smaller limit for that attempt. Ignore missing, invalid, ambiguous or stale metadata from a previous model or endpoint. [Ollama running-model metadata](https://docs.ollama.com/api/ps)
- Budget narration and compaction separately. Reserve the intended output and account for request framing when known. Label estimates and unknown overhead. Use reliable token counts where available and otherwise reuse Lorebound's estimate of one token per four UTF-8 bytes. Use the same estimator in the preview and request planner. If usable capacity is unknown, show how to set the context limit and reply allowance in Models. Keep the existing character-based narration fallback while automatic compaction waits for a usable budget. [Current estimator](../../../frontend/src/lib/contextLimits.ts)
- Preserve any saved **Accepted history** character cap as a cap on the prior-story section, including summaries. It can shorten the effective protected range, which the preview explains. In **When needed** mode, the cap alone never triggers a model call. A cap of zero skips history and compaction for that profile.

### Scheduling and narration

- In the adventure's Story settings, I can choose **When needed** or **During active use**. **When needed** is the default for new and existing adventures and disables idle compaction. Generate or player Retry can compact once if the candidate history, after the saved character cap and before token trimming, exceeds the usable narration budget. This can happen below the chunk threshold. An optional Lorebook omission or an observed cache miss alone does not trigger compaction. **During active use** also allows one bounded idle pass after a newly accepted turn in the visible workspace if a threshold has been reached. Opening, resuming, or leaving a story idle by itself sends no compaction request.
- Keep the newest accepted prose verbatim up to the protected target where the budget allows, retaining the whole passage at the protection boundary when it fits. Count characters in accepted authored and generated prose using the app's Unicode character count. Current player input, editor drafts and provisional replies stay outside compaction sources. Keep older raw prose eligible for narration until a valid summary covering it is available.
- Use the remaining history budget for valid summaries and older raw prose, prioritizing newer coverage when the full context is too large. Serialize the selected ranges in chronological order with no duplicate raw and summary coverage. Keep the required narration instructions, style, author notes and player input, and preserve Lorebook activation, ordering and exclusions. Keep stable earlier summary text and placement across normal requests. Place changing context later where the adapter supports it and the guidance keeps its intended effect. [Lorebook activation](STORY-0044-activate-lorebook-entries-from-keywords-in-local-story.md)
- Give Generate, Retry and Stop priority over idle work. Allow at most one active compaction job per adventure across tabs. If a compaction fails or cannot make effective room, keep the draft and use the existing budgeted narration fallback, with omitted ranges visible. An exact, measured overflow before any prose can use one shorter narration retry with its original settings and lore snapshot. It may use the action's compaction allowance if still available. A generic overflow or a failure after output starts follows the existing failure behavior. Stop cancels the active work and fences late results and subsequent dispatch. A failed block can be retried explicitly or reevaluated when its source or relevant settings change.

### Hierarchical compaction and provenance

- Compactions are stored alongside the full current accepted prose in the local adventure. When I scroll back in Story, I can read the complete authored and generated passages in their original order, including ranges represented by a merged summary in the model prompt. That local history is available after reload and restart without a model request.
- For first-level compaction, select the oldest contiguous span of unprotected, currently uncompacted accepted prose. A proactive pass requires at least one raw chunk target's worth of eligible text. Treat the chunk size as a target and prefer whole passages. Use a smaller range under context pressure or when the summarizer's budget requires it. If one oversized passage cannot safely fit, use a bounded paragraph or Unicode-safe text range with exact provenance. Only send source text for the selected range and the dedicated summary instructions. The instructions preserve chronology and distinguish established outcomes from attempts, speculation and rumors.
- For higher levels, merge adjacent valid summaries of the same level, with at least two inputs and continuous source coverage outside the protected range. Apply the merge threshold to the total input summary characters. A pressure-triggered merge may use a smaller group if it frees useful space. Keep earlier groups stable until a merge is actually performed. When a raw chunk and a merge are both due, prefer one idle pass with at most one of each, so the next narration can see both changes together. The parent supplies the covered range in the prompt and its children remain available for provenance and a finer-grained fallback.
- Accept only complete, nonempty summaries that reduce the applicable footprint. The retained percentages are targets. Show the actual sizes and preserve the source when the model refuses, truncates, returns malformed text, or produces no savings. Bound each request to its available input and output budgets. A compaction can never commit a story passage, modify a draft, or change world state.
- Store each summary as a record owned by its adventure. Record its text, level, and ordered source passage IDs with fingerprints of the current accepted prose. Record the exact text span for any partial passage. Merged summaries also reference their child summaries, which trace back to the original passages. The Context sidebar links to the current passages and shows progress, failure, coverage, and rebuild status.
- If the protected range grows across a summary, use raw prose for the newly protected text and only reuse summaries that are wholly outside that range. Revalidate the source passages, adventure identity, and job eligibility before publishing a result.
- Show the capacity, planned action, protected prose, summaries and omissions in the Context preview. Generation details records what each actual request sent, including a separate compaction attempt if one ran, provider usage when reported, and fallback reasons. Previewing incurs no generation. Keep actual attempt diagnostics within the existing session lifetime and use only current sources for new prompts.

### History boundaries

| Operation | History at the boundary | Compaction handling |
| --- | --- | --- |
| Keep Later Turns | Replace the selected passage and keep the later passages. | Remove summaries that used the changed passage and every merged summary that depends on them. Retain unaffected children and other summaries. |
| Delete All After Point | Keep the selected passage with its saved edit and remove every later passage, including the generated reply in the same turn if the cut is at its authored passage. | Remove summaries with any changed or removed source passage and all their dependent parents. Read surviving uncovered prose directly. |
| Committed Undo | Remove the latest accepted turn and its passages. | Apply the same invalidation and raw-prose fallback. Reevaluate the protected range against the shorter history. |
| Fork | Copy all accepted prose through the selected turn, inclusive, into the independent adventure. | Copy completed, valid summaries only if every source passage or span matches the copied prefix. Store their references and child summaries under the fork's own adventure. A summary that crosses the fork point is omitted from the fork. |

- When a cut passes through a merged summary, reuse any complete, valid child wholly on the retained side and use raw prose for the remaining uncovered passages. A cut at the end of a summary preserves that summary if all its sources still match. Eligibility for narration still depends on the retained adventure's protected range and budget. [Current history](../../decisions/ADR-0017-single-current-history-without-revisions.md) · [Story-prefix Fork](STORY-0015-independent-committed-story-prefix-fork.md)
- Update summary records in the same transaction as each history change. Fork inherits the compaction policy and copies completed records that pass the source checks, including records temporarily excluded by the fork's protected range. Pending jobs, failures, and provider request state stay with the source. A late result may be published only to its originating adventure if its sources and eligibility still match. Fork, editing, and committed Undo complete locally without a model request. Later compaction follows the resulting adventure's policy.
- Compaction data is owned and removed with its adventure. An independent fork retains its own copies when its source adventure is deleted. Adventure deletion is covered by the [library operations story](STORY-0008-adventure-library-operations-templates-starting-world-and-backup.md).

### Cost estimates and measurements

- Keep provider and route pricing separate from presets and user-edited sizes. The DeepSeek reference preset shows the published direct tariffs per million tokens and the documented context reference. For a live connection, use the effective route's capacity, verified or configured rates and any reported cost. A gateway or locally served model may have different economics. Label missing prices, usage and capacity as unknown. [DeepSeek models and rates](https://api-docs.deepseek.com/quick_start/pricing/) · [DeepSeek model metadata](https://api-docs.deepseek.com/api/list-models/) · [OpenRouter model listing](https://openrouter.ai/deepseek/deepseek-v4.1-flash-1017)
- Record reported prompt, completion, cache hit and miss counts, and reasoning and cache writes when available. Accept DeepSeek's `prompt_cache_hit_tokens` and `prompt_cache_miss_tokens`, and the relevant normalized fields on supported routes. Distinguish zero from missing or invalid usage, and avoid counting reasoning twice when included in completion. Estimate reuse from the preceding unchanged prompt prefix on comparable narration requests on the same route, bounded by that prefix's size. New player text, a changed prefix, a different route and compaction requests are accounted for separately. Record observed history growth per request, realized compaction ratios and measured overhead from actual use. [DeepSeek cache behavior and usage](https://api-docs.deepseek.com/guides/kv_cache/) · [DeepSeek Chat Completions usage](https://api-docs.deepseek.com/api/create-chat-completion/) · [OpenRouter caching and routes](https://openrouter.ai/blog/tutorials/prompt-caching-sticky-routing/)
- Offer a cost-based chunk size recommendation that I can apply. Start with the preset or manual values when measurements are sparse. With comparable usage and known rates, estimate the separate summary call, the additional cache cost of the changed suffix, and expected savings over a stated future request count. Compare feasible sizes and compare compacting now with deferring. Show the assumptions and break-even requests, and make the sizing estimate advisory. If estimated savings per request are zero or negative, show that there is no savings-based break-even. The settings and actual capacity govern scheduling even when pricing data is unavailable.

## DeepSeek reference calculation

DeepSeek documents `deepseek-flash` for V4.1 Flash and shows a 1,048,576-token total window and a 393,216-token output ceiling in the `/models` example. Use the active endpoint's effective limit and the intended output reserve in the actual planner. Direct off-peak rates are $0.003 cached input, $0.15 uncached input and $0.60 output per million tokens. Peak rates double all three. Price and capacity inputs are scoped to the actual route. [DeepSeek pricing](https://api-docs.deepseek.com/quick_start/pricing/) · [DeepSeek model metadata](https://api-docs.deepseek.com/api/list-models/) · [OpenRouter V4.1 Flash 1017](https://openrouter.ai/deepseek/deepseek-v4.1-flash-1017)

At the owner's sample ratio of 463 characters per 81 tokens, 30,558 protected plus 42,000 eligible characters is about 12,694 tokens of raw prose before instructions, existing summaries, and framing. A 20% target retains roughly 8,400 characters per full raw chunk. Four such summaries total 33,600 characters, and merging that group aims for 16,800. Lorebound's current estimate for the same raw character count is about 18,140 tokens for ASCII text, and varies with UTF-8 byte length. Use the sample ratio for the example cost model and the measured or app-estimated size for capacity.

The supplied long-run formula gives about 41,631 characters with full prefix reuse and negligible fixed overhead. The same model suggests about 33,935 at 99% reuse and 21,846 at 95%. These are scenario results. The calculation assumes steady history growth of 463 characters per request and a 20% retained ratio. For the 42,000-character chunk, the supplied off-peak warm-cache scenario gives roughly $0.003 up front and $0.0000176 in savings per subsequent request, with break-even at 170 requests. The 23,150-character scenario gives 206. The simplified comparison with zero extra recache cost and warm future reads gives 113 requests for either size. These comparisons assume the same chunk would otherwise remain raw in those future requests. If compaction can wait, compare savings until the next realistic compaction opportunity using the actual changed suffix and the route's cache behavior. [DeepSeek prefix matching and cache lifecycle](https://api-docs.deepseek.com/guides/kv_cache/)

For a first estimate, value each token saved at the expected read price, `p × cached price + (1 − p) × uncached price`, where `p` estimates reuse of the unchanged prefix. Break-even requests are the one-time compaction and incremental recache costs divided by those savings per request, rounded up. The recache estimate compares the two request layouts from their first changed token and can include more than the protected text. Future story length and cache expiry stay scenario inputs until there is evidence for them.

## Approved behavior

- Default to **When needed**. Offer **During active use** as an explicit opt-in after accepted turns. Keep economic recommendations advisory while cache reuse and the number of future requests are uncertain.
- Treat the known model or request budget as the capacity trigger. Keep the existing character cap as an independent content limit and explain when it takes effect first. On a small window, preserve as much of the protected text as fits and do useful compaction only when it can reclaim room.
- Limit a foreground action to one compaction call, then narrate with the best fitting valid context and report any omitted ranges. Large backlogs can be compacted across later requests or proactive passes. Keep DeepSeek as a reference preset and test fixture for this story. Live DeepSeek use can follow a supported authenticated route.

## Verification plan

- Verify character thresholds, exact fits, variable passage sizes, multilingual text, an oversized passage, an authored-only turn, a history cap below protection, and a model too small for the configured protected range. Cover capacity discovery, manual and effective limits, unknown capacity, and measured versus generic overflow.
- Verify raw and multi-level compaction, stable unaffected prefixes, chronological coverage, shrinking and growing protection, and valid fallback after edit, truncation, Undo, and Fork. Exercise SQLite persistence and process restart for settings, text, provenance and invalidation. Confirm only the appropriate accepted source text reaches each compaction request.
- Exercise cuts before, exactly at the end of, and inside a first-level or merged summary. Include an authored-passage cut that removes the same-turn generated reply, and Undo back to a newly protected range. Verify that affected summaries and their parents disappear atomically, fully retained children remain reusable, and uncovered retained text is verbatim. Fork during an in-flight compaction and verify independent copies, no suffix or late-result leakage, and idempotent retry. Run these operations with the provider unavailable.
- After a raw compaction and a subsequent merge, reopen the adventure with the provider unavailable and compare the older authored and generated passages shown in Story with the original accepted passages.
- With simulated providers behind the browser-host gate, compare the preview, compaction requests, narrator payloads and Generation details. Exercise both policies, reopening an idle story, explicit retry, a failed or cancelled compaction, pruning or narration fallback, unchanged required guidance and Lorebook behavior, and concurrent tabs with a late provider result after a source edit or model switch.
- Verify the sample calculation, cache reuse sensitivity, zero and missing counts, different routes, changed prefixes, and nonprofitable compaction. The DeepSeek fixture exercises metadata and usage without requiring paid requests. Run `agentctl verify` before marking implementation complete and present the verification evidence for owner acceptance.

## Notes

### N001
Owner requested replacing fixed turn groups with configurable recent-history protection and hierarchical character-based compaction, a capacity-only setting, known effective context, and a DeepSeek V4.1 Flash reference. The revised timing, thresholds, fallback behavior and provider scope await owner approval.

### N002
Owner approved the proposed compaction behavior on 2026-11-29 and asked to confirm local history access. The full current accepted prose remains in the adventure, and Story can display older passages verbatim after compaction, merge, reload, and restart without a model request. The acceptance criteria and verification plan make this explicit.

### N003
Owner asked to define summary ownership and behavior when edits, Undo, or Fork cut through a compaction. The proposed boundary rules use accepted passage IDs and exact source spans, preserve complete valid summaries, and use verbatim retained prose for uncovered ranges. Reusing complete summaries in an independent fork is pending owner review.

### N004
Owner approved the history boundary rules and authorized implementation.

### N005
Implemented SQLite-backed hierarchical compaction with verbatim local history, transactional invalidation and independent Fork copy, configurable timing and profile settings, effective context budgeting, prompt inspection, and advisory cost estimates. All seven agentctl verify gates passed on the final implementation, including 168 TypeScript tests, Go/SQLite boundary and late-result tests, and the real browser host with process restart. Provider replies and DeepSeek usage were simulated.

### N006
The owner accepted the verified implementation on 2026-11-29 after confirming that When needed compacts only when a narration request needs room.

### N007
The owner requested integration through a new branch. Closure takes effect when the feature branch is merged into main.
