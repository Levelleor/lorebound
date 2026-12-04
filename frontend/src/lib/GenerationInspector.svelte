<script lang="ts">
  import type { GenerationDiagnostics } from './generationDiagnostics';
  import LoreActivation from './LoreActivation.svelte';
  import { modelServers } from './modelServers';
  import { contextPresetLabels, contextSectionLabels, contextSections } from './contextLimits';

  export let diagnostics: GenerationDiagnostics;
  const labels = { running: 'In progress', complete: 'Response complete', failed: 'Failed', stopped: 'Stopped' };
  const retryReasons = {
    'unknown-overage': 'The server did not provide an exact overage for an automatic retry.',
    'insufficient-history': 'There was too little older story history to trim for an automatic retry.',
    'partial-response': 'The server returned some prose before the overflow.'
  };
  const number = new Intl.NumberFormat();
  const noteScopes = [
    { key: 'global', label: 'Global author notes' },
    { key: 'adventure', label: 'Author notes for this adventure' }
  ] as const;
</script>

<details class="generation-inspector">
  <summary>Generation details · {labels[diagnostics.status]}</summary>
  <div class="generation-details">
    <dl>
      <dt>Stage</dt><dd>Story narration</dd>
      <dt>Requested connection</dt><dd>{diagnostics.profileName}</dd>
      <dt>Server type</dt><dd>{modelServers[diagnostics.server].diagnosticLabel}</dd>
      <dt>Requested model</dt><dd>{diagnostics.requestedModel}</dd>
      <dt>Response mode</dt><dd>{diagnostics.streaming ? 'Streaming' : 'Completed response'}</dd>
      <dt>Request timeout</dt><dd>{diagnostics.timeoutMs / 1000} seconds</dd>
      <dt>Browser elapsed</dt><dd>{diagnostics.elapsedMs === null ? 'Available when this attempt ends' : `${diagnostics.elapsedMs} ms`}</dd>
    </dl>
    <p>Other model settings use server defaults; their effective values and model routing are unknown. Elapsed time includes browser/network work through response validation, not server compute time.</p>
    {#if diagnostics.context}
      {@const context = diagnostics.context}
      <p class="usage-heading">Story context · {contextPresetLabels[context.limits.preset]}</p>
      {#if context.blocked}<p>No request was sent. Character counts describe the prepared prompt.</p>{/if}
      <dl aria-label="Context character counts">
        {#each contextSections as section}
          <dt>{contextSectionLabels[section]}</dt><dd>{context.counts[section]} / {context.limits[section]} characters</dd>
        {/each}
      </dl>
      {#if context.historyTrimmed}<p>Older accepted history was trimmed to fit its character limit.</p>{/if}
    {/if}
    {#if diagnostics.budget}
      {@const budget = diagnostics.budget}
      <p class="usage-heading">First prompt token budget</p>
      <p>{number.format(budget.estimatedInput)} estimated input tokens of {number.format(budget.inputBudget)} available. Provider overhead is unmeasured.</p>
      {#if budget.estimatedInput > budget.inputBudget}<p>Required text exceeds the estimated input budget.</p>{/if}
      {#if budget.historyTrimmed}<p>Older accepted history was trimmed to fit the estimated token budget.</p>{/if}
    {/if}
    {#if !diagnostics.context?.blocked}
      <p class="usage-heading">Narration style guidance</p>
      {#if diagnostics.narration}<pre class="style-guidance">{diagnostics.narration}</pre>
      {:else}<p>No narration preferences selected.</p>{/if}
    {/if}
    {#if diagnostics.authorNotes && (diagnostics.requests?.length || diagnostics.context?.blocked)}
      {#each noteScopes as { key, label } (key)}
        <p class="usage-heading">{label}</p>
        {#if !diagnostics.authorNotes[key].trim()}
          <p>No note was set for this scope.</p>
        {:else if diagnostics.context?.blocked}
          <p>This note was part of the blocked request.</p>
        {:else}
          <pre class="author-notes-guidance">{diagnostics.authorNotes[key]}</pre>
        {/if}
      {/each}
    {/if}
    {#if diagnostics.lorebook}
      <p class="usage-heading">Lorebook activation</p>
      {#if diagnostics.lorebook.entries.length}
        <LoreActivation entries={diagnostics.lorebook.entries} sent={Boolean(diagnostics.requests?.length)} />
        {#if diagnostics.requests?.length && diagnostics.lorebook.text}
          <p class="usage-heading">Lorebook text sent</p>
          <pre class="lorebook-guidance">{diagnostics.lorebook.text}</pre>
        {:else if diagnostics.requests?.length}
          <p>No Lorebook text was sent.</p>
        {/if}
      {:else}<p>No Lorebook entries were selected.</p>{/if}
    {/if}
    {#each diagnostics.requests ?? [] as request, index}
      <details class="story-request">
        <summary>Request {index + 1}{request.historyTrimTarget === undefined ? '' : ' · Automatic overflow retry'}</summary>
        {#if request.historyTrimTarget !== undefined}
          <p>Oldest story history was trimmed with a target of {number.format(request.historyTrimTarget)} estimated tokens.</p>
        {/if}
        {#if request.overflow !== undefined}
          <p>Server reported context overflow.</p>
          {#if request.overflow}
            <p>Server reported {request.overflow.lowerBound ? 'at least ' : ''}{number.format(request.overflow.promptTokens)} input tokens and a {number.format(request.overflow.contextWindow)}-token context window.</p>
            {#if request.overflow.replyTokens !== undefined}<p>Server checked {number.format(request.overflow.replyTokens)} reply tokens.</p>{/if}
          {/if}
          {#if request.retrySkipped}<p>{retryReasons[request.retrySkipped]}</p>{/if}
        {/if}
        {#each request.omittedHistory ?? [] as range}
          <p>Omitted accepted prose · characters {number.format(range.start + 1)}–{number.format(range.end)}.</p>
        {/each}
        {#if request.excerpts?.length}
          <p class="usage-heading">Episodic recall sent</p>
          {#each request.excerpts as excerpt (excerpt.passageId)}
            <p>Turn {excerpt.turnOrder} · Passage {excerpt.passageId}</p>
            <pre>{excerpt.text}</pre>
          {/each}
        {/if}
        {#each request.messages as message}
          <p class="usage-heading">{message.role === 'system' ? 'System message' : 'User message'}</p>
          <pre>{message.content}</pre>
        {/each}
      </details>
    {/each}
    {#each diagnostics.compaction ?? [] as attempt}
      <details class="request-details">
        <summary>Story compaction · Level {attempt.level}</summary>
        <p>{number.format(attempt.sourceCharacters)} source characters · Target {number.format(attempt.targetCharacters)}{attempt.savedCharacters === null ? '' : ` · Saved ${number.format(attempt.savedCharacters)}`}</p>
        {#if attempt.error}<p>{attempt.error}</p>{/if}
        {#if attempt.usage}
          <p>Provider reported {attempt.usage.prompt ?? 'unknown'} input and {attempt.usage.completion ?? 'unknown'} output tokens.</p>
        {/if}
        {#each attempt.messages as message}
          <p class="usage-heading">{message.role === 'system' ? 'System message' : 'User message'}</p>
          <pre>{message.content}</pre>
        {/each}
      </details>
    {/each}
    <p class="usage-heading">Provider-reported tokens</p>
    {#if diagnostics.usage}
      <dl>
        <dt>Input tokens</dt><dd>{diagnostics.usage.prompt ?? 'Not reported'}</dd>
        <dt>Output tokens</dt><dd>{diagnostics.usage.completion ?? 'Not reported'}</dd>
        <dt>Total tokens</dt><dd>{diagnostics.usage.total ?? 'Not reported'}</dd>
        {#if diagnostics.usage.cached !== undefined}<dt>Cached input</dt><dd>{diagnostics.usage.cached}</dd>{/if}
        {#if diagnostics.usage.uncached !== undefined}<dt>Uncached input</dt><dd>{diagnostics.usage.uncached}</dd>{/if}
        {#if diagnostics.usage.reasoning !== undefined}<dt>Reasoning tokens</dt><dd>{diagnostics.usage.reasoning}</dd>{/if}
        {#if diagnostics.usage.cost !== undefined}<dt>Reported cost</dt><dd>{diagnostics.usage.cost}</dd>{/if}
        {#if diagnostics.usage.cacheWrites !== undefined}<dt>Cache writes</dt><dd>{diagnostics.usage.cacheWrites}</dd>{/if}
      </dl>
    {:else}
      <p>No valid usage reported for this attempt.</p>
    {/if}
    <p>Latest attempt in this workspace session.</p>
  </div>
</details>

<style>
  .generation-inspector
  {
    margin: 24px 0;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--card);
    color: var(--muted-foreground);
    font: 12px/1.6 var(--font-ui);
    overflow-wrap: anywhere;
  }

  summary
  {
    padding: 12px;
    color: var(--foreground);
    cursor: pointer;
  }

  .story-request
  {
    margin-top: 12px;
    border-top: 1px solid var(--border);
  }

  .generation-details
  {
    padding: 0 12px 12px;
  }

  dl
  {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
    gap: 6px 12px;
    margin: 0;
  }

  dd
  {
    margin: 0;
    color: var(--foreground);
  }

  p
  {
    margin: 12px 0 0;
  }

  pre
  {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font: inherit;
    color: var(--foreground);
  }

  .usage-heading
  {
    margin-bottom: 6px;
    color: var(--foreground);
    font-weight: 600;
  }
</style>
