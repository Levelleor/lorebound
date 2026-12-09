<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { host } from '../lib/host';
  import { prepareCreate, type Library, type Snapshot, type CreateRequest } from '../lib/library';
  import '../lib/appearance.css';
  import StoryWorkspace from '../lib/StoryWorkspace.svelte';
  import ConnectionSettings from '../lib/ConnectionSettings.svelte';
  import ContextSidebar from '../lib/ContextSidebar.svelte';
  import GlobalAuthorNotes from '../lib/GlobalAuthorNotes.svelte';
  import { indexRecall, recallExcerpts } from '../lib/episodicRecall';
  import { ModelError, generateLocal, localItemInterpreter, type Connections } from '../lib/models';
  import { simulatedGeneration, type GenerationInput, type GenerationOutput } from '../lib/coordinator';
  import { compactionKey, foregroundCompaction, loadStoryMemory, proactiveCompaction, runCompaction, storyMemory, type LoadedMemory } from '../lib/storyMemory';
  import { recordCompactionSample, recordNarrationSample, usageKey } from '../lib/compactionCosts';
  import type { StoryRequestDetails } from '../lib/generationDiagnostics';
  import type { CompactionPlan } from '../lib/compaction';
  import type { CompactionAttemptDetails, DiagnosticsObserver } from '../lib/generationDiagnostics';
  import { schemaVersion } from '../lib/library';
  import type { Projection } from '../lib/story';

  let library: Library | null = null;
  let current: Snapshot | null = null;
  let title = '';
  let busy = true;
  let error = '';
  let pending: CreateRequest | null = null;
  let mobileView = 'story';
  let heading: HTMLHeadingElement;
  let loadSequence = 0;
  let storyStatus = '✓ Saved';
  let storyLocked = false;
  let modelLocked = false;
  let modelsOpen = false;
  let globalNotesOpen = false;
  let connections: Connections | null = null;
  let modelSequence = 0;
  let pendingModelRead: AbortSignal | null = null;
  let promptDraft: string | null = null;
  let promptStory: { projection: Projection; turns: Snapshot['turns'] } | null = null;
  let idleWork: AbortController | null = null;
  let idleDone: Promise<void> | null = null;
  let compactionRunning = false;
  let compactionAttempt: CompactionAttemptDetails | null = null;
  let recentNarration: { key: string; messages: StoryRequestDetails['messages']; history: GenerationInput['history'] } | null = null;
  let failedPlan: { key: string; plan: CompactionPlan; snapshot: Snapshot; modelRevision: number } | null = null;

  function stopIdle()
  {
    idleWork?.abort();
  }

  function sameStory(snapshot: Snapshot): boolean
  {
    return current?.epoch === snapshot.epoch && current.adventure.id === snapshot.adventure.id
      && current.adventure.version === snapshot.adventure.version;
  }

  async function compact(snapshot: Snapshot, loaded: LoadedMemory, plan: CompactionPlan, signal: AbortSignal, idle: boolean, onDispatch?: (attempt: CompactionAttemptDetails) => void)
  {
    const key = compactionKey(plan, snapshot, loaded.modelRevision, loaded.state?.revision ?? 0);
    if (key === failedPlan?.key) return;
    compactionRunning = true;
    try
    {
      const result = await runCompaction(snapshot, loaded, plan, signal, idle, onDispatch);
      loaded.state = result.state;
      if (sameStory(snapshot))
      {
        compactionAttempt = result.attempt;
        recordCompactionSample(usageKey(snapshot.epoch, snapshot.adventure.id, loaded.profile), result.attempt);
        if (result.attempt.error && !signal.aborted && !result.attempt.error.includes('already running'))
          failedPlan = { key, plan, snapshot, modelRevision: loaded.modelRevision };
        else if (!result.attempt.error) failedPlan = null;
      }
      return result.attempt;
    }
    finally { compactionRunning = false; }
  }

  function scheduleCompaction(snapshot: Snapshot, retry = false)
  {
    if (idleWork || document.visibilityState !== 'visible' || modelLocked || !sameStory(snapshot)) return;
    const work = new AbortController();
    idleWork = work;
    const failed = retry ? failedPlan : null;
    if (retry) failedPlan = null;
    idleDone = (async () =>
    {
      const settings = await host.readConnections(snapshot.epoch);
      const profile = settings.mode === 'local' && settings.profiles.find(value => value.id === settings.activeProfileId);
      if (!profile || !sameStory(snapshot) || work.signal.aborted) return;
      const loaded = await loadStoryMemory(snapshot, profile, settings.revision, work.signal);
      if (!loaded.state || !sameStory(snapshot)) return;
      if (failed && failed.snapshot.adventure.id === snapshot.adventure.id
        && failed.snapshot.adventure.version === snapshot.adventure.version && failed.modelRevision === settings.revision)
      {
        await compact(snapshot, loaded, failed.plan, work.signal, false);
        return;
      }
      if (!loaded.state.idle) return;
      for (const kind of ['raw', 'merge'] as const)
      {
        if (work.signal.aborted || !sameStory(snapshot) || document.visibilityState !== 'visible') break;
        const plan = proactiveCompaction(loaded, kind);
        if (plan) await compact(snapshot, loaded, plan, work.signal, true);
      }
    })().catch(() => {}).finally(() =>
    {
      if (idleWork === work)
      {
        idleWork = null;
        idleDone = null;
      }
    });
  }

  $: activeProfile = connections?.profiles.find(profile => profile.id === connections?.activeProfileId);
  $: narrationLabel = pendingModelRead ? 'Reading model settings…'
    : !connections ? 'Models · Settings unavailable'
    : connections.mode === 'simulation' ? 'Simulated generation · No AI connected'
    : activeProfile ? `${activeProfile.name} · ${activeProfile.model}` : 'Local model · Choose a profile in Models';

  async function loadModels(epoch: string)
  {
    const sequence = ++modelSequence;
    connections = null;
    try
    {
      const value = await host.readConnections(epoch);
      if (sequence === modelSequence && library?.epoch === epoch) connections = value;
    }
    catch { /* Model settings failures do not block manual library work. */ }
  }

  async function refreshPreviewModels(): Promise<void>
  {
    const epoch = library?.epoch;
    if (!epoch) return;
    const sequence = modelSequence;
    try
    {
      const value = await host.readConnections(epoch);
      if (sequence === modelSequence && library?.epoch === epoch && value.revision > (connections?.revision ?? -1))
        connections = value;
    }
    catch { /* Keep the last confirmed model settings until a read succeeds. */ }
  }

  async function narrate(request: GenerationInput, signal: AbortSignal, onProgress?: (text: string) => void, onDiagnostics?: DiagnosticsObserver): Promise<GenerationOutput>
  {
    signal.throwIfAborted();
    stopIdle();
    const snapshot = current;
    if (!snapshot) throw new ModelError('Open an adventure before generating.');
    // A startup read must never overwrite the selection captured by this attempt.
    const sequence = ++modelSequence;
    let settings: Connections;
    pendingModelRead = signal;
    const clearPendingRead = () =>
    {
      if (pendingModelRead === signal) pendingModelRead = null;
    };
    signal.addEventListener('abort', clearPendingRead, { once: true });
    try
    {
      settings = structuredClone(await host.readConnections(snapshot.epoch));
    }
    catch
    {
      signal.throwIfAborted();
      if (sequence === modelSequence) connections = null;
      throw new ModelError('Model settings could not be read. Open Models and reload settings before trying again. Your input is retained; no generation request was sent.');
    }
    finally
    {
      signal.removeEventListener('abort', clearPendingRead);
      clearPendingRead();
    }
    signal.throwIfAborted();
    if (sequence !== modelSequence || current?.adventure.id !== snapshot.adventure.id || library?.epoch !== snapshot.epoch)
      throw new DOMException('Generation abandoned.', 'AbortError');
    if (settings.revision >= (connections?.revision ?? -1)) connections = settings;
    if (settings.mode === 'simulation') return simulatedGeneration(request, signal);
    const profile = settings.profiles.find(profile => profile.id === settings.activeProfileId);
    if (!profile) throw new ModelError('Choose and save a local profile in Models before generating. Your input is retained.');
    const target = { schemaVersion, epoch: snapshot.epoch, adventureId: snapshot.adventure.id };
    let narration;
    try
    {
      narration = await host.readNarration(target);
    }
    catch
    {
      signal.throwIfAborted();
      throw new ModelError('Narration settings could not be read. Open Narration style and reload settings before trying again. Your input is retained; no model request was sent.');
    }
    signal.throwIfAborted();
    let notes;
    try
    {
      const [global, adventure] = await Promise.all([host.readGlobalAuthorNotes(target.epoch), host.readAuthorNotes(target)]);
      notes = { global: global.notes, adventure: adventure.notes };
    }
    catch
    {
      signal.throwIfAborted();
      throw new ModelError('Author notes could not be read. Check Global author notes and the notes in Narration style. Your input is retained and no model request was sent.');
    }
    signal.throwIfAborted();
    let lorebook;
    try
    {
      lorebook = await host.readLorebook(target);
    }
    catch
    {
      signal.throwIfAborted();
      throw new ModelError('Lorebook entries could not be read. Open Lorebook and reload entries before trying again. Your input is retained.');
    }
    signal.throwIfAborted();
    if (idleDone) await idleDone;
    signal.throwIfAborted();
    const [loaded, recallSetting] = await Promise.all([
      loadStoryMemory(snapshot, profile, settings.revision, signal),
      host.readStoryRecall(target).catch(() =>
      {
        signal.throwIfAborted();
        throw new ModelError('Episodic recall settings could not be read. Your input is retained.');
      })
    ]);
    signal.throwIfAborted();
    const verifyRecall = (setting: typeof recallSetting) =>
    {
      signal.throwIfAborted();
      if (!sameStory(snapshot) || setting.version !== snapshot.adventure.version || !setting.enabled)
        throw new ModelError('The story or its recall setting changed. Generate again with the current story. Your input is retained.');
    };
    if (recallSetting.enabled) verifyRecall(recallSetting);
    const guidance = { style: narration.style, notes, lore: lorebook.entries };
    const attempts: CompactionAttemptDetails[] = [];
    let attempted = false;
    const compactForNarration = async (plan: CompactionPlan) =>
    {
      attempted = true;
      const result = await compact(snapshot, loaded, plan, signal, false, attempt =>
      {
        onDiagnostics?.({ profileName: profile.name, server: profile.kind, requestedModel: profile.model,
          streaming: Boolean(onProgress), timeoutMs: profile.timeoutMs, usage: null, compaction: [attempt] });
      });
      if (result) attempts.push(result);
      signal.throwIfAborted();
    };
    const plan = foregroundCompaction(loaded, request, guidance);
    if (plan) await compactForNarration(plan);
    const memory = loaded.state?.summaries.length || attempted || recallSetting.enabled ? storyMemory(loaded) : null;
    const recall = recallSetting.enabled ? {
      candidates: {
        excerpts: loaded.profile.contextWindowTokens === undefined ? [] : recallExcerpts(indexRecall(snapshot.turns), request.input),
        protectedStart: memory!.protectedStart
      },
      beforeDispatch: async () =>
      {
        const latest = await host.readStoryRecall(target).catch(() =>
        {
          signal.throwIfAborted();
          throw new ModelError('The story could not be checked before sending recall. Your input is retained.');
        });
        verifyRecall(latest);
      }
    } : undefined;
    const observe: DiagnosticsObserver = detail =>
    {
      const messages = detail.requests?.at(-1)?.messages;
      if (messages && detail.usage)
      {
        const key = usageKey(snapshot.epoch, snapshot.adventure.id, profile);
        const sample = { key, messages, history: request.history };
        if (detail.requests?.length === 1)
          recordNarrationSample(key, detail.usage, sample, recentNarration?.key === key ? recentNarration : undefined);
        recentNarration = sample;
      }
      onDiagnostics?.(attempts.length ? { ...detail, compaction: [...attempts] } : detail);
    };
    const text = await generateLocal(loaded.profile, request, signal, fetch, onProgress, observe, narration.style, notes, lorebook.entries,
      memory?.parts, async (window, budget) =>
      {
        if (attempted) return;
        loaded.profile = { ...loaded.profile, contextWindowTokens: Math.min(loaded.profile.contextWindowTokens ?? window, window) };
        const recovery = foregroundCompaction(loaded, request, guidance, budget);
        if (recovery)
        {
          await compactForNarration(recovery);
          return storyMemory(loaded).parts;
        }
      }, recall);
    const interpret = localItemInterpreter(profile);
    return { text, interpretItems: async (messages, signal) =>
    {
      stopIdle();
      if (idleDone) await idleDone;
      signal.throwIfAborted();
      return interpret(messages, signal);
    } };
  }

  function modelsSaved(value: Connections)
  {
    if (value.epoch !== library?.epoch) return;
    stopIdle();
    ++modelSequence;
    connections = value;
  }

  function message(cause: unknown) {
    const value = String(cause);
    if (value.includes('wrong_epoch')) return 'The library has changed. Reload the library before continuing.';
    if (value.includes('adventure_not_found')) return 'This adventure could not be found. Return to the library to choose another.';
    if (value.includes('title_too_long') || value.includes('invalid_request')) return 'Use an adventure title of 160 characters or fewer.';
    if (value.includes('unsupported_library')) return 'This library could not be read by this version of Lorebound.';
    return 'Lorebound could not reach or save to your library. Check that Lorebound is running, then retry.';
  }

  async function showPassage(passageId: string)
  {
    mobileView = 'story';
    await tick();
    const passage = document.getElementById(`passage-${passageId}`);
    passage?.focus({ preventScroll: true });
    passage?.scrollIntoView({ block: 'center' });
  }

  async function focusHeading() { await tick(); document.querySelector<HTMLHeadingElement>('h1')?.focus(); }
  function setAddress(id?: string) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('adventure', id); else url.searchParams.delete('adventure');
    window.history.pushState({}, '', url);
  }
  async function load() {
    stopIdle();
    failedPlan = null;
    compactionAttempt = null;
    const sequence = ++loadSequence;
    busy = true; error = ''; current = null; storyLocked = false; modelLocked = false; modelsOpen = false; globalNotesOpen = false; storyStatus = '✓ Saved';
    try {
      const next = await host.list();
      const id = new URL(window.location.href).searchParams.get('adventure');
      const snapshot = id ? await host.read(next.epoch, id) : null;
      if (sequence !== loadSequence) return;
      library = next; current = snapshot;
      void loadModels(next.epoch);
      if (pending && pending.epoch !== next.epoch) {
        pending = null;
        error = 'The library changed. Your title is retained; choose whether to create it in this library.';
      }
    } catch (cause) { if (sequence === loadSequence) error = message(cause); }
    finally { if (sequence === loadSequence) busy = false; }
  }
  async function openAdventure(id: string) {
    if (!library || busy) return;
    const sequence = ++loadSequence;
    busy = true; error = '';
    try {
      const snapshot = await host.read(library.epoch, id);
      if (sequence !== loadSequence) return;
      current = snapshot;
      mobileView = 'story'; setAddress(id); await focusHeading();
    } catch (cause) { if (sequence === loadSequence) error = message(cause); }
    finally { if (sequence === loadSequence) busy = false; }
  }
  async function createAdventure() {
    if (!library || busy) return;
    const sequence = ++loadSequence;
    busy = true; error = '';
    try {
      pending ??= prepareCreate(library.epoch, title, crypto.randomUUID(), crypto.randomUUID());
      const result = await host.create(pending);
      // The original creation receipt may precede turns accepted in another tab.
      // Keep the same pending request until a coherent current read succeeds.
      const snapshot = await host.read(result.snapshot.epoch, result.snapshot.adventure.id);
      if (sequence !== loadSequence) return;
      current = snapshot;
      // A lost reply is resolved by retrying this unchanged request, never a fresh ID.
      pending = null; title = ''; mobileView = 'story'; setAddress(current.adventure.id);
      await focusHeading();
    } catch (cause) { if (sequence === loadSequence) error = message(cause); }
    finally { if (sequence === loadSequence) busy = false; }
  }
  async function showLibrary() {
    if (busy || storyLocked) return;
    setAddress(); await load(); await focusHeading();
  }
  onMount(() => {
    const ready = () => { void load(); };
    if (window.wails) ready(); else window.addEventListener('wails:runtime:ready', ready, { once: true });
    const visibility = () => { if (document.visibilityState !== 'visible') stopIdle(); };
    window.addEventListener('popstate', ready);
    document.addEventListener('visibilitychange', visibility);
    return () => { stopIdle(); document.removeEventListener('visibilitychange', visibility); loadSequence++; modelSequence++; window.removeEventListener('wails:runtime:ready', ready); window.removeEventListener('popstate', ready); };
  });
</script>

<svelte:head><title>{current ? `${current.adventure.title} — Lorebound` : 'Lorebound'}</title></svelte:head>
<header class="topbar">
  <a class="brand" href="/" onclick={(event) => { event.preventDefault(); void showLibrary(); }} aria-label="Lorebound adventure library">▤ <span>Lorebound</span></a>
  <div class="header-actions">
    <span class="save-status" role="status">{busy ? 'Loading…' : pending ? 'Creation unconfirmed' : current && !error ? storyStatus : library && !error ? 'Library ready' : 'Unavailable'}</span>
    <button class="quiet" aria-label="Global author notes" title="Global author notes" onclick={() => globalNotesOpen = true} disabled={!library || busy || modelLocked}>
      <span aria-hidden="true">✎</span> <span class="settings-text">Global author notes</span>
    </button>
    <button class="quiet" aria-label="Model settings" onclick={() => modelsOpen = true} disabled={!library || busy || modelLocked}>⚙ <span class="settings-text">Models</span></button>
    {#if current}<button class="quiet" onclick={showLibrary} disabled={busy || storyLocked}>Library</button>{/if}
  </div>
</header>

{#if modelsOpen && library}<ConnectionSettings epoch={library.epoch} onSaved={modelsSaved} onClose={() => modelsOpen = false} />{/if}
{#if globalNotesOpen && library}<GlobalAuthorNotes epoch={library.epoch} onClose={() => globalNotesOpen = false} />{/if}

{#if error || (pending && !busy)}
  <div class="error-banner" role="alert">
    <span>{error || 'Creation has not been confirmed. Retry to recover the result without creating a duplicate.'}</span>
    {#if pending}<button onclick={createAdventure} disabled={busy}>Retry creation</button>{/if}
    <button onclick={load} disabled={busy}>Reload library</button>
    {#if !current}<button onclick={showLibrary} disabled={busy}>Back to library</button>{/if}
  </div>
{/if}

{#if current}
  <nav class="mobile-switch" aria-label="Adventure view">
    <button aria-pressed={mobileView === 'story'} onclick={() => mobileView = 'story'}>Story</button>
    <button aria-pressed={mobileView === 'world'} onclick={() => mobileView = 'world'}>World</button>
  </nav>
  <div class="workspace">
    {#key current.adventure.id}
      <StoryWorkspace snapshot={current} mobileHidden={mobileView !== 'story'} generateNarration={narrate} sourceLabel={narrationLabel} canStream={connections?.mode === 'local' && Boolean(activeProfile)}
        onAccepted={scheduleCompaction}
        onUpdate={(update) =>
        {
          if (!sameStory(update.snapshot) || update.modelLocked) stopIdle();
          current = update.snapshot;
          storyStatus = update.status;
          storyLocked = update.locked;
          modelLocked = update.modelLocked;
          promptDraft = update.draft;
          const previous = promptStory?.projection;
          const next = update.projection;
          if (!previous || previous.epoch !== next.epoch || previous.adventureId !== next.adventureId
            || previous.version !== next.version || previous.blocked !== next.blocked)
            promptStory = { projection: next, turns: update.snapshot.turns };
        }} />
    {/key}
    {#key current.epoch + ':' + current.adventure.id}
      <ContextSidebar mobileHidden={mobileView !== 'world'} epoch={current.epoch} adventureId={current.adventure.id}
        profile={connections?.mode === 'local' ? activeProfile : undefined} draft={promptDraft} projection={promptStory?.projection ?? null}
        turns={promptStory?.turns ?? []} onShowPassage={showPassage} onRefreshModels={refreshPreviewModels}
        {compactionRunning} {compactionAttempt} onRetryCompaction={() => current && scheduleCompaction(current, true)} onPolicyChanged={idle => { if (!idle) stopIdle(); }} />
    {/key}
  </div>
{:else}
  <main class="library-pane">
    <section class="reader">
      <p class="eyebrow">Your library</p>
      <h1 bind:this={heading} tabindex="-1">Every story starts somewhere.</h1>
      <p class="intro">Start with a blank page, or return to an adventure.</p>
      <form onsubmit={(event) => { event.preventDefault(); void createAdventure(); }}>
        <label for="adventure-title">Adventure title <span class="optional">(optional)</span></label>
        <input id="adventure-title" bind:value={title} maxlength="160" placeholder="Untitled Adventure" disabled={busy || !!pending} />
        <button class="primary" type="submit" disabled={!library || busy || !!pending}>{busy ? 'Please wait…' : 'Start blank adventure'}</button>
      </form>
      <div class="library-heading"><h2>Saved adventures</h2><button class="quiet" onclick={load} disabled={busy}>Refresh</button></div>
      {#if busy}<p role="status">Loading your library…</p>
      {:else if library && library.adventures.length === 0}<p class="empty-library">Your adventures will appear here.</p>
      {:else if library}
        <ul class="adventure-list">{#each library.adventures as item (item.id)}<li><button onclick={() => openAdventure(item.id)} disabled={busy} data-adventure-id={item.id}><span>{item.title}</span><span class="resume">Resume →</span></button></li>{/each}</ul>
      {/if}
    </section>
  </main>
{/if}
