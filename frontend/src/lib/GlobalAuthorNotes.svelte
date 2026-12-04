<script lang="ts">
  import { onMount } from 'svelte';
  import { authorNotesLimit, readAuthorNotesText, type GlobalAuthorNotes } from './authorNotes';
  import { host } from './host';
  import { schemaVersion } from './library';

  export let epoch: string;
  export let onClose: () => void;

  let dialog: HTMLDialogElement;
  let notes: GlobalAuthorNotes | null = null;
  let text = '';
  let busy = false;
  let error = '';
  let notice = '';
  $: count = [...text].length;

  async function load()
  {
    busy = true;
    error = '';
    try
    {
      notes = await host.readGlobalAuthorNotes(epoch);
      text = notes.notes;
    }
    catch { error = 'Global author notes could not be loaded. Try reloading them.'; }
    finally { busy = false; }
  }

  async function save(event: SubmitEvent)
  {
    event.preventDefault();
    if (!notes || busy) return;
    error = '';
    notice = '';
    let value: string;
    try { value = readAuthorNotesText(text); }
    catch
    {
      error = 'Use valid text of 4,000 characters or fewer.';
      return;
    }

    busy = true;
    try
    {
      notes = await host.saveGlobalAuthorNotes({ schemaVersion, epoch, notes: value });
      notice = 'Global author notes saved.';
    }
    catch (cause)
    {
      error = String(cause).includes('wrong_epoch')
        ? 'The library changed. Reload the library before saving these notes. Your edit is still here.'
        : 'The save could not be confirmed. Your edit is still here. Save again to retry.';
    }
    finally { busy = false; }
  }

  onMount(() =>
  {
    dialog.showModal();
    void load();
  });
</script>

<dialog bind:this={dialog} aria-labelledby="global-notes-heading" onclose={onClose} oncancel={event => { if (busy) event.preventDefault(); }}>
  <div class="dialog-heading">
    <h2 id="global-notes-heading">Global author notes</h2>
    <button type="button" class="quiet" aria-label="Close global author notes" disabled={busy} onclick={() => dialog.close()}>✕</button>
  </div>
  <p class="supporting" id="global-notes-help">Writing guidance for local Story narration in every adventure in this library.</p>
  {#if error}<p class="story-error" role="alert">{error}</p>{/if}
  {#if notes}
    <form onsubmit={save}>
      <label for="global-note-text">Notes for all adventures</label>
      <textarea id="global-note-text" aria-describedby="global-notes-help global-notes-count" rows="5" bind:value={text}
        disabled={busy} oninput={() => notice = ''}></textarea>
      <div class="dialog-actions">
        <span class="supporting" id="global-notes-count">{count.toLocaleString()} / {authorNotesLimit.toLocaleString()} characters</span>
        <button class="primary" type="submit" disabled={busy || text === notes.notes}>Save global author notes</button>
      </div>
      {#if notice}<p class="supporting" role="status">{notice}</p>{/if}
    </form>
  {:else if busy}
    <p role="status">Loading global author notes…</p>
  {:else}
    <button type="button" onclick={load}>Reload global author notes</button>
  {/if}
</dialog>

<style>
  dialog { width: calc(100% - 32px); max-width: 576px; max-height: 90dvh; overflow: auto; padding: 24px; border: 1px solid var(--border); border-radius: 6px; background: var(--card); color: var(--foreground); }
  dialog::backdrop { background: rgb(0 0 0 / .8); }
  h2 { margin: 0; font-size: 24px; }
  form { margin-top: 20px; padding: 0; border: 0; }
  textarea { width: 100%; resize: vertical; }
  .dialog-heading, .dialog-actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .dialog-actions { flex-wrap: wrap; }
</style>
