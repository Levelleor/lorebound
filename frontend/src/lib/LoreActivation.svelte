<script lang="ts">
  import type { LoreContextEntry } from './lorebook';

  export let entries: LoreContextEntry[];
  export let sent = false;

  const resultLabels = { excluded: 'Excluded', characters: 'Skipped · Character limit', tokens: 'Skipped · Estimated token budget' };
  const sourceLabels = { input: 'player input', passage: 'latest accepted passage' };
</script>

<ul aria-label="Lorebook activation">
  {#each entries as entry}
    <li>
      <span class="entry-title">{entry.title}</span>
      <span> · {entry.kind} · {entry.result === 'included' ? (sent ? 'Sent' : 'Fits') : resultLabels[entry.result]}</span>
      {#if entry.activation === 'include'}<span class="reason">Manual include</span>{/if}
      {#each entry.matches as match}
        <span class="reason">Matched “{match.trigger}” in {sourceLabels[match.source]}</span>
      {/each}
    </li>
  {/each}
</ul>

<style>
  ul { margin: 8px 0; padding-left: 18px; overflow-wrap: anywhere; }
  li + li { margin-top: 6px; }
  .entry-title { color: var(--foreground); }
  .reason { display: block; }
</style>
