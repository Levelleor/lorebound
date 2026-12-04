<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { StoryAuthorNotes } from './authorNotes';
  import { characterCount, contextSectionLabels } from './contextLimits';
  import { indexRecall, recallExcerpts, type RecallReport } from './episodicRecall';
  import { host } from './host';
  import { schemaVersion } from './library';
  import LoreActivation from './LoreActivation.svelte';
  import type { LoreEntry } from './lorebook';
  import { resolveModelCapacity, type ModelProfile } from './models';
  import { buildStoryMemory, compactionSettings, planCompaction, type CompactionState } from './compaction';
  import { flashOffPeak, readCompactionSamples, recommendChunk, usageKey } from './compactionCosts';
  import type { CompactionAttemptDetails } from './generationDiagnostics';
  import type { NarrationStyle } from './narration';
  import { watchPromptChanges } from './promptChanges';
  import { previewStoryPrompt } from './promptPreview';
  import { acceptedPromptHistory, documentToText, plainTextToDocument, type Projection, type Turn } from './story';

  export let mobileHidden: boolean;
  export let epoch: string;
  export let adventureId: string;
  export let profile: ModelProfile | undefined;
  export let draft: string | null;
  export let projection: Projection | null;
  export let turns: readonly Turn[];
  export let onShowPassage: (passageId: string) => void;
  export let onRefreshModels: () => Promise<void>;
  export let compactionRunning = false;
  export let compactionAttempt: CompactionAttemptDetails | null = null;
  export let onRetryCompaction: () => void = () => {};
  export let onPolicyChanged: (idle: boolean) => void = () => {};

  type Tab = 'scene' | 'context';
  const number = new Intl.NumberFormat();
  const tabs = [
    { id: 'scene', label: 'Scene', icon: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z' },
    { id: 'items', label: 'Items', icon: 'm12 2 9 5v10l-9 5-9-5V7l9-5Zm0 20V12m9-5-9 5-9-5m4.5-2.5 9 5' },
    { id: 'lore', label: 'Lore', icon: 'M12 21V6m0 0C9 3 5 3 2 4v14c4-1 7 0 10 3 3-3 6-4 10-3V4c-3-1-7-1-10 2Z' },
    { id: 'context', label: 'Context', icon: 'm12 2 10 5-10 5L2 7l10-5ZM2 12l10 5 10-5M2 17l10 5 10-5' }
  ] as const;

  let tab: Tab = 'scene';
  let nav: HTMLDivElement;
  let mounted = false;
  let sequence = 0;
  let readFailed = false;
  let compactions: CompactionState | null = null;
  let savingPolicy = false;
  let recallSetting: Awaited<ReturnType<typeof host.readStoryRecall>> | null = null;
  let recallSequence = 0;
  let savingRecall = false;
  let recallError = '';
  const recallOmissions: Record<RecallReport['omitted'][number]['reason'], string> = {
    'already-in-prompt': 'The quote is already in the prompt.',
    budget: 'The quote does not fit the history or prompt budget.',
    'excerpt-limit': 'Two quotes are already included.'
  };
  let futureRequests = 100;
  let cachedRate = flashOffPeak.cached;
  let uncachedRate = flashOffPeak.uncached;
  let outputRate = flashOffPeak.output;
  let costError = '';
  let applyingSize = false;
  $: samples = currentSamples(profile, epoch, adventureId, compactionAttempt, draft);
  function currentSamples(selected: ModelProfile | undefined, library: string, id: string,
    _attempt: CompactionAttemptDetails | null, _draft: string | null)
  {
    return selected && readCompactionSamples(usageKey(library, id, selected));
  }
  $: reuse = samples && samples.shared > 0 ? samples.hits / samples.shared : 1;
  $: recommendation = settings && samples && Number.isSafeInteger(futureRequests) && futureRequests > 0
    && [cachedRate, uncachedRate, outputRate].every(rate => Number.isFinite(rate) && rate >= 0) && cachedRate <= uncachedRate
    ? recommendChunk(settings.chunk, settings.protected, settings.retained, samples, futureRequests, reuse,
      { cached: cachedRate, uncached: uncachedRate, output: outputRate }, profile?.model.includes('deepseek') ? 463 / 81 : 4,
      Math.min(1000000, Math.max(0, Math.floor(((effectiveProfile?.contextWindowTokens ?? 1000000) - 120) / (1 + settings.retained)))),
      chunk => recacheSuffix(memory, chunk)) : null;

  function recacheSuffix(value: ReturnType<typeof buildStoryMemory> | null, chunk: number)
  {
    if (!value) return 0;
    const firstRaw = value.parts.find(part => !part.summary && part.end <= value.protectedStart);
    if (!firstRaw) return value.total - value.protectedStart;
    const end = firstRaw.start + chunk;
    return value.parts.reduce((count, part) =>
    {
      if (part.end <= end) return count;
      return count + (part.summary ? characterCount(part.text) : part.end - Math.max(end, part.start));
    }, 0);
  }

  async function applySize(chunk: number)
  {
    if (!profile) return;
    const selected = profile;
    costError = '';
    applyingSize = true;
    try
    {
      const value = await host.readConnections(epoch);
      if (value.activeProfileId !== selected.id || profile !== selected) throw new Error('model_settings_changed');
      const profiles = value.profiles.map(item => item.id === selected.id
        ? { ...item, compaction: { ...compactionSettings(item), chunk } } : item);
      await host.saveConnections({ schemaVersion, epoch, expectedRevision: value.revision, mode: value.mode, activeProfileId: value.activeProfileId, profiles });
      await onRefreshModels();
    }
    catch { costError = 'The settings changed or the recommendation could not be saved.'; }
    finally { applyingSize = false; }
  }
  let policyError = '';
  let capacity: Awaited<ReturnType<typeof resolveModelCapacity>> | null = null;
  let capacityProbe: AbortController | null = null;
  let guidance: { style: NarrationStyle; notes: StoryAuthorNotes; entries: LoreEntry[] } | null = null;

  $: hasLocalProfile = Boolean(profile);
  $: if (mounted && tab === 'context') void loadCompactions(epoch, adventureId, projection?.version);
  $: if (mounted && tab === 'context') void loadRecall(epoch, adventureId, projection?.version);
  $: if (mounted && tab === 'context') void readCapacity(profile);
  $: effectiveProfile = profile && { ...profile, contextWindowTokens: capacity ? capacity.window : profile.contextWindowTokens };
  $: memory = tab === 'context' && effectiveProfile && projection && (compactions?.version === projection.version || recallSetting?.enabled)
    ? buildStoryMemory(projection.passages, compactions?.version === projection.version ? compactions.summaries : [], compactionSettings(effectiveProfile)) : null;
  $: settings = profile && compactionSettings(profile);
  $: if (mounted && tab === 'context' && hasLocalProfile) void loadGuidance(epoch, adventureId);
  $: history = tab === 'context' && projection?.epoch === epoch && projection.adventureId === adventureId && !projection.blocked
    ? acceptedPromptHistory(projection) : null;
  $: playerText = tab === 'context' ? draftText(draft) : null;
  $: recallIndex = tab === 'context' && recallSetting?.enabled && effectiveProfile?.contextWindowTokens !== undefined
    && recallSetting.version === projection?.version ? indexRecall(turns) : null;
  $: recall = recallSetting?.enabled && recallSetting.version === projection?.version && memory && playerText !== null
    ? { protectedStart: memory.protectedStart, excerpts: recallIndex ? recallExcerpts(recallIndex, playerText) : [] } : undefined;
  $: preview = effectiveProfile && guidance && history && playerText !== null
    ? previewStoryPrompt(effectiveProfile, { input: playerText, history }, guidance.style, guidance.notes, guidance.entries,
      memory && (compactions?.summaries.length || effectiveProfile.contextWindowTokens !== undefined || recall) ? memory.parts : undefined, recall) : null;

  async function loadRecall(targetEpoch: string, targetId: string, _version?: number)
  {
    const sequence = ++recallSequence;
    try
    {
      const value = await host.readStoryRecall({ schemaVersion, epoch: targetEpoch, adventureId: targetId });
      if (sequence === recallSequence && !savingRecall)
      {
        recallSetting = value;
        recallError = '';
      }
    }
    catch
    {
      if (sequence === recallSequence && !savingRecall) recallError = 'Episodic recall settings could not be read.';
    }
  }

  async function saveRecall(enabled: boolean)
  {
    savingRecall = true;
    recallError = '';
    try { recallSetting = await host.saveStoryRecall({ schemaVersion, epoch, adventureId }, enabled); }
    catch { recallError = 'Episodic recall could not be saved. Try again.'; }
    finally
    {
      ++recallSequence;
      savingRecall = false;
    }
    if (!recallError) void loadRecall(epoch, adventureId, projection?.version);
  }

  async function loadCompactions(targetEpoch: string, targetId: string, version?: number)
  {
    try
    {
      const value = await host.readCompactions({ schemaVersion, epoch: targetEpoch, adventureId: targetId });
      if (epoch === targetEpoch && adventureId === targetId && (version === undefined || projection?.version === value.version))
        compactions = value;
    }
    catch { compactions = null; }
  }

  async function readCapacity(selected: ModelProfile | undefined)
  {
    capacityProbe?.abort();
    capacity = null;
    if (!selected) return;
    const probe = new AbortController();
    capacityProbe = probe;
    try
    {
      const value = await resolveModelCapacity(selected, probe.signal);
      if (!probe.signal.aborted) capacity = value;
    }
    catch { /* A later profile read replaced this request. */ }
  }

  async function savePolicy(idle: boolean)
  {
    savingPolicy = true;
    policyError = '';
    try
    {
      compactions = await host.saveCompactionPolicy({ schemaVersion, epoch, adventureId }, idle);
      onPolicyChanged(idle);
    }
    catch { policyError = 'Story compaction settings could not be saved.'; }
    finally { savingPolicy = false; }
  }

  function draftText(value: string | null): string | null
  {
    if (value === null) return null;
    try { return value.trim() ? documentToText(plainTextToDocument(value)) : ''; }
    catch { return null; }
  }

  async function loadGuidance(targetEpoch: string, targetId: string): Promise<void>
  {
    const attempt = ++sequence;
    const target = { schemaVersion, epoch: targetEpoch, adventureId: targetId };
    readFailed = false;
    try
    {
      const [narration, global, adventure, lore] = await Promise.all([
        host.readNarration(target), host.readGlobalAuthorNotes(targetEpoch), host.readAuthorNotes(target), host.readLorebook(target)
      ]);
      if (attempt === sequence) guidance = { style: narration.style, notes: { global: global.notes, adventure: adventure.notes }, entries: lore.entries };
    }
    catch
    {
      if (attempt === sequence) readFailed = true;
    }
  }

  function selectTab(next: Tab)
  {
    if (tab === next) return;
    tab = next;
    if (next === 'context') void onRefreshModels();
    else ++sequence;
  }

  async function handleTabKey(event: KeyboardEvent)
  {
    let next: Tab;
    if (event.key === 'Home') next = 'scene';
    else if (event.key === 'End') next = 'context';
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = tab === 'scene' ? 'context' : 'scene';
    else return;
    event.preventDefault();
    selectTab(next);
    await tick();
    nav.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus();
  }

  onMount(() =>
  {
    mounted = true;
    const unwatch = watchPromptChanges((change, remote) =>
    {
      if (tab !== 'context' || change?.epoch !== epoch) return;
      if (change.kind === 'global-author-notes')
      {
        if (profile) void loadGuidance(epoch, adventureId);
        return;
      }
      if (!change.adventureId && remote) void onRefreshModels();
      if (change.adventureId === adventureId)
      {
        if (change.kind !== 'recall')
        {
          if (profile) void loadGuidance(epoch, adventureId);
          void loadCompactions(epoch, adventureId, projection?.version);
        }
        if (remote) void loadRecall(epoch, adventureId, projection?.version);
      }
    });
    return () =>
    {
      ++sequence;
      ++recallSequence;
      capacityProbe?.abort();
      unwatch();
    };
  });
</script>

<aside class:mobile-hidden={mobileHidden} class="context-rail" aria-label="World context">
  <div class="context-tabs" role="tablist" aria-label="World context" bind:this={nav}>
    {#each tabs as item (item.id)}
      <button type="button" id={`world-tab-${item.id}`} role="tab" aria-selected={tab === item.id}
        aria-controls={item.id === 'scene' || item.id === 'context' ? `world-panel-${item.id}` : undefined}
        tabindex={tab === item.id ? 0 : -1} disabled={item.id === 'items' || item.id === 'lore'}
        onclick={() => { if (item.id === 'scene' || item.id === 'context') selectTab(item.id); }} onkeydown={handleTabKey}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"
          stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={item.icon} /></svg>
        {item.label}
      </button>
    {/each}
  </div>
  <div id="world-panel-scene" class="context-body" role="tabpanel" aria-labelledby="world-tab-scene" hidden={tab !== 'scene'} tabindex="0">
    <p class="eyebrow">Current scene</p>
    <h2>An unwritten world</h2>
    <p>No characters or places recorded.</p>
  </div>
  <div id="world-panel-context" class="context-body" role="tabpanel" aria-labelledby="world-tab-context" hidden={tab !== 'context'} tabindex="0">
    <div class="prompt-heading">
      <h2 class="eyebrow">Next prompt</h2>
      {#if preview}
        <span class="prompt-total" aria-label={`Estimated input ${number.format(preview.total)} tokens${preview.capacity === undefined ? '' : ` of ${number.format(preview.capacity)}`}`}>
          ≈ {number.format(preview.total)}{preview.capacity === undefined ? ' tokens' : ` / ${number.format(preview.capacity)}`}
        </span>
      {/if}
    </div>
    {#if !profile}
      <p class="supporting">Select a local profile in Models to preview the next prompt.</p>
    {:else if projection?.blocked}
      <p class="supporting">This adventure is read-only.</p>
    {:else if !guidance && readFailed}
      <p class="supporting">The saved prompt settings could not be read.</p>
      <button class="quiet" type="button" onclick={() => loadGuidance(epoch, adventureId)}>Retry preview</button>
    {:else if !guidance || draft === null}
      <p class="supporting" role="status">Preparing preview…</p>
    {:else if playerText === null}
      <p class="prompt-warning">Enter a valid Story passage of up to 20,000 characters to preview the prompt.</p>
    {:else if preview}
      {@const scale = Math.max(preview.total, preview.capacity ?? 0)}
      <div class="prompt-bar" aria-hidden="true">
        {#each preview.rows as row (row.section)}
          <span data-section={row.section} style:width={`${100 * row.tokens / scale}%`}></span>
        {/each}
      </div>
      <dl class="prompt-breakdown" aria-label="Estimated tokens by section">
        {#each preview.rows as row (row.section)}
          <div>
            <dt><span class="swatch" data-section={row.section} aria-hidden="true"></span>{row.label}</dt>
            <dd>{number.format(row.tokens)}</dd>
          </div>
        {/each}
      </dl>
      {#if readFailed}
        <p class="supporting" role="status">Showing the last loaded prompt settings.</p>
        <button class="quiet" type="button" onclick={() => loadGuidance(epoch, adventureId)}>Retry preview</button>
      {/if}
      <p class="supporting prompt-reply">{preview.replyAllowance === undefined ? 'Reply allowance unknown.' : `${number.format(preview.replyAllowance)} tokens reserved for the reply in this preview.`}</p>
      {#if preview.budget && preview.overBy > 0}
        <p class="prompt-warning">Required text is estimated at {number.format(preview.total)} tokens, above the input budget of {number.format(preview.budget.inputBudget)}.</p>
      {/if}
      <p class="supporting prompt-estimate">Token estimates exclude provider overhead.{preview.capacity === undefined ? ' Model limit unknown.' : ''}</p>
      {#if preview.context?.historyTrimmed || preview.budget?.historyTrimmed || preview.context?.blocked}
        <ul class="prompt-omissions">
          {#if preview.context?.historyTrimmed}<li>Older story trimmed to its character limit.</li>{/if}
          {#if preview.budget?.historyTrimmed}<li>Older story trimmed to the estimated token budget.</li>{/if}
          {#if preview.context}
            {@const { counts, limits } = preview.context}
            {#each ['authorNotes', 'playerInput'] as section}
              {@const key = section as 'authorNotes' | 'playerInput'}
              {#if counts[key] > limits[key]}
                <li class="prompt-warning">Generation blocked · {contextSectionLabels[key]} has {number.format(counts[key])} characters, with a limit of {number.format(limits[key])}.</li>
              {/if}
            {/each}
          {/if}
        </ul>
      {/if}
      {#if preview.loreActivation.length}
        <h3>Lorebook activation</h3>
        <LoreActivation entries={preview.loreActivation} />
      {/if}
      {#if preview.recall}
        {@const result = preview.recall}
        <section class="recall-panel" aria-label="Planned episodic recall">
          <h3>Episodic recall preview</h3>
          {#if result.unavailable === 'unknown-capacity'}
            <p class="supporting">Set a model context limit to include quotes.</p>
          {:else if result.unavailable === 'blocked'}
            <p class="supporting">Resolve the prompt character limit to include quotes.</p>
          {:else if !result.excerpts.length && !result.omitted.length}
            <p class="supporting">{playerText?.trim() ? 'No matching accepted passage.' : 'Enter Story input to look for matching passages.'}</p>
          {/if}
          {#each result.excerpts as excerpt (excerpt.passageId)}
            <blockquote>{excerpt.text}</blockquote>
            <a href={`#passage-${excerpt.passageId}`} onclick={event => { event.preventDefault(); onShowPassage(excerpt.passageId); }}>Source passage · Turn {excerpt.turnOrder}</a>
          {/each}
          {#if result.omitted.length}
            <ul class="prompt-omissions">
              {#each result.omitted as item (item.passageId)}
                <li>Turn {item.turnOrder} · {recallOmissions[item.reason]}</li>
              {/each}
            </ul>
          {/if}
        </section>
      {/if}
    {/if}
    <div class="recall-panel">
      <h3>Story settings</h3>
      <label class="recall-option">
        <input type="checkbox" disabled={savingRecall || !recallSetting || projection?.blocked}
          checked={recallSetting?.enabled ?? false} onchange={event => saveRecall(event.currentTarget.checked)} />
        <span>Episodic recall</span>
      </label>
      <p class="supporting">Look for matching quotes in earlier accepted Story passages.</p>
      {#if recallError}
        <p role="status">{recallError}</p>
        {#if !recallSetting}<button class="quiet" type="button" onclick={() => loadRecall(epoch, adventureId, projection?.version)}>Retry settings</button>{/if}
      {/if}
    </div>
    {#if compactions}
      <div class="compaction-panel">
        <h3>Story compaction</h3>
        {#each preview?.omissions ?? [] as range}
          <p class="supporting">Omitted accepted prose · characters {number.format(range.start + 1)}–{number.format(range.end)}.</p>
        {/each}
        <label for="compaction-policy">Compaction timing</label>
        <select id="compaction-policy" disabled={savingPolicy || projection?.blocked}
          value={compactions.idle ? 'idle' : 'needed'} onchange={event => savePolicy(event.currentTarget.value === 'idle')}>
          <option value="needed">When needed</option>
          <option value="idle">During active use</option>
        </select>
        {#if policyError}<p role="alert">{policyError}</p>{/if}
        {#if effectiveProfile && settings && memory}
          {@const protectedCharacters = memory.total - memory.protectedStart}
          {@const cap = effectiveProfile.contextLimits?.history ?? Infinity}
          {@const available = preview?.rows.find(row => row.section === 'history')?.tokens}
          <p class="supporting">Protected recent prose · {number.format(Math.min(protectedCharacters, cap))} characters before token trimming. Target {number.format(settings.protected)} characters.</p>
          {#if cap < protectedCharacters}<p class="supporting">The Accepted history character cap shortens the protected range.</p>{/if}
          {#if preview?.budget?.historyTrimmed}<p class="supporting">The usable token budget can shorten the protected range further.</p>{/if}
          <p class="supporting">Raw chunk {number.format(settings.chunk)} characters · Merge threshold {number.format(settings.merge)} characters.</p>
          {#if effectiveProfile.contextWindowTokens === undefined}
            <p class="supporting">Set a context limit and reply allowance in Models to enable automatic compaction.</p>
          {:else}
            <p class="supporting">{capacity?.source ?? 'Saved limit'} · {number.format(effectiveProfile.contextWindowTokens)} total tokens{available === undefined ? '' : ` · ≈ ${number.format(available)} history tokens selected`}.</p>
            {#if preview?.budget?.historyTrimmed && effectiveProfile.replyReserveTokens !== undefined && cap > 0}
              <p class="supporting">The next narration may compact eligible older prose to fit the budget.</p>
            {:else if compactions.idle && cap > 0 && (planCompaction(memory, settings, effectiveProfile.contextWindowTokens, 'raw', false) || planCompaction(memory, settings, effectiveProfile.contextWindowTokens, 'merge', false))}
              <p class="supporting">A compaction is eligible after the next accepted turn.</p>
            {/if}
          {/if}
        {/if}
        {#if compactionRunning || compactions.running}
          <p role="status">Compacting story history…</p>
        {:else if compactionAttempt?.error}
          <p role="status">{compactionAttempt.error}</p>
          <button class="quiet" onclick={onRetryCompaction}>Retry compaction</button>
        {/if}
        {#if compactionAttempt?.messages.length}
          <details class="compaction-record">
            <summary>Latest compaction request</summary>
            <p class="supporting">{number.format(compactionAttempt.sourceCharacters)} source characters
              {compactionAttempt.savedCharacters === null ? '' : ` · ${number.format(compactionAttempt.savedCharacters)} saved`}.</p>
            {#if compactionAttempt.usage?.cost !== undefined}<p>Reported cost · {compactionAttempt.usage.cost}</p>{/if}
            {#each compactionAttempt.messages as message}
              <p>{message.content}</p>
            {/each}
          </details>
        {/if}
        {#if effectiveProfile && settings && samples}
          <details class="compaction-record">
            <summary>Estimate compaction cost</summary>
            <p class="supporting">Scenario rates per million tokens start at the DeepSeek direct off-peak reference. Enter rates for your route to estimate its cost.</p>
            <label>Cached input rate <input type="number" min="0" step="any" bind:value={cachedRate} /></label>
            <label>Uncached input rate <input type="number" min="0" step="any" bind:value={uncachedRate} /></label>
            <label>Output rate <input type="number" min="0" step="any" bind:value={outputRate} /></label>
            <label>Future narration requests <input type="number" min="1" bind:value={futureRequests} /></label>
            <p class="supporting">{samples.shared ? `Observed prefix reuse ≈ ${Math.round(reuse * 100)}%` : 'Warm-cache scenario · Prefix reuse has not been measured.'}</p>
            {#if samples.requests}<p class="supporting">Observed growth · {number.format(Math.round(samples.newCharacters / samples.requests))} accepted characters per request.</p>{/if}
            {#if recommendation}
              {#if recommendation.net > 0}
                <p>Suggested chunk · {number.format(recommendation.chunk)} characters.</p>
                <button class="quiet" disabled={applyingSize || !samples.shared || recommendation.chunk === settings.chunk} onclick={() => applySize(recommendation.chunk)}>Apply chunk size</button>
              {:else}
                <p>Deferring costs less over this number of requests.</p>
              {/if}
              <p class="supporting">{recommendation.breakEven === null ? 'No savings-based break-even.' : `Break-even estimate · ${number.format(recommendation.breakEven)} requests.`}</p>
            {/if}
            {#if costError}<p role="alert">{costError}</p>{/if}
          </details>
        {/if}
        {#each compactions.summaries as summary (summary.id)}
          <details class="compaction-record">
            <summary>Level {summary.level} · {number.format(summary.sources.length)} source passages</summary>
            <p class="supporting">{number.format(characterCount(summary.text))} characters{preview?.summaryIds.includes(summary.id) ? ' · Selected for the next prompt' : ''}.</p>
            <p>{summary.text}</p>
            <ul>
              {#each summary.sources as source, index}
                <li><a href={`#passage-${source.passageId}`}>Source passage {index + 1}</a></li>
              {/each}
            </ul>
          </details>
        {/each}
      </div>
    {/if}
  </div>
</aside>

<style>
  .compaction-panel { margin-top: 18px; border-top: 1px solid var(--border); padding-top: 12px; }
  .recall-panel { margin-top: 18px; border-top: 1px solid var(--border); padding-top: 12px; overflow-wrap: anywhere; }
  .recall-panel blockquote { margin: 8px 0 4px; white-space: pre-wrap; }
  .recall-panel a { color: var(--primary); }
  .recall-option { display: flex; align-items: center; gap: 8px; margin: 8px 0; }
  .recall-option input { flex: none; width: 14px; height: 14px; margin: 0; padding: 0; accent-color: var(--primary); }
  .compaction-panel select { width: 100%; margin: 6px 0; }
  .compaction-record { margin-top: 8px; overflow-wrap: anywhere; }
  .compaction-record input { width: 100%; }
  .compaction-record p { white-space: pre-wrap; }
  .compaction-record a { color: var(--primary); }

  .context-tabs
  {
    position: sticky;
    top: 0;
    z-index: 1;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    border-bottom: 1px solid var(--sidebar-border);
    background: var(--sidebar);
  }

  .context-tabs button
  {
    display: grid;
    justify-items: center;
    gap: 4px;
    padding: 8px 2px 12px;
    border: 0;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    color: var(--muted-foreground);
    font: 11px/1.4 var(--font-ui);
  }

  .context-tabs button[aria-selected='true'] { border-bottom-color: var(--primary); color: var(--foreground); }
  .context-tabs button:disabled { opacity: .8; }
  .context-tabs button:focus-visible, .context-body:focus-visible { outline-offset: -2px; }
  .context-body { padding: 20px; }
  #world-panel-scene p:last-child { color: var(--muted-foreground); line-height: 1.6; }
  .prompt-heading { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 6px 12px; }
  .prompt-heading h2 { margin: 0; font: 600 11px/1.4 var(--font-ui); color: var(--muted-foreground); }
  .prompt-total { font: 12px/1.4 var(--font-mono); }

  .prompt-bar
  {
    display: flex;
    height: 8px;
    margin: 12px 0 16px;
    overflow: hidden;
    border-radius: 4px;
    background: var(--sidebar-border);
  }

  .prompt-bar > span, .swatch { background: var(--section-color); }
  [data-section='systemStyle'] { --section-color: oklch(0.69 0.027 75); }
  [data-section='authorNotes'] { --section-color: oklch(0.7 0.1 320); }
  [data-section='lorebook'] { --section-color: oklch(0.76 0.12 70); }
  [data-section='history'] { --section-color: oklch(0.72 0.09 210); }
  [data-section='recall'] { --section-color: oklch(0.63 0.16 285); }
  [data-section='playerInput'] { --section-color: oklch(0.72 0.12 150); }

  .prompt-breakdown { display: grid; gap: 8px; margin: 0; }
  .prompt-breakdown > div { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
  .prompt-breakdown dd { margin: 0; color: var(--muted-foreground); font: 12px/1.4 var(--font-mono); }
  .swatch { display: inline-block; width: 8px; height: 8px; margin-right: 8px; border-radius: 2px; }
  .prompt-reply { margin: 18px 0 0; }
  .prompt-estimate { margin: 4px 0 0; }
  .prompt-warning { color: var(--foreground); font-size: 12px; }
  h3 { margin: 16px 0 0; font: 600 12px/1.4 var(--font-ui); }
  .prompt-omissions { display: grid; gap: 6px; margin: 12px 0 0; padding-left: 16px; overflow-wrap: anywhere; color: var(--muted-foreground); font-size: 12px; }
</style>
