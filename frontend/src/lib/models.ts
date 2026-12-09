import { ContextOverflowError, ModelError, contextOverflow, endpointUrl, readJson, requestValue, type ModelEndpoint } from './modelTransport.ts';
import { discoverOllamaModels, generateOllama, testOllamaConnection } from './ollama.ts';
import { isModelServer, type ModelServer } from './modelServers.ts';
export { ModelError, endpointUrl } from './modelTransport.ts';
import { schemaVersion } from './library.ts';
import { isID, isObject, plainTextToDocument } from './story.ts';
import type { GenerationInput } from './coordinator.ts';
import type { DiagnosticsObserver, GenerationDetails, StoryRequestDetails, TokenUsage } from './generationDiagnostics.ts';
import type { NarrationStyle } from './narration.ts';
import type { StoryAuthorNotes } from './authorNotes.ts';
import type { LoreEntry } from './lorebook.ts';
import type { RecallCandidates } from './episodicRecall.ts';
import { contextSectionLabels, characterCount, estimatePromptTokens, isContextLimits, type ContextLimits } from './contextLimits.ts';
import { validCompaction, type CompactionPlan, type CompactionSettings, type HistoryPart } from './compaction.ts';
import type { ItemInterpreter } from './storyItems.ts';
import { fitHistoryParts, omittedHistory, storyHistoryMessage, prepareLocalStoryPrompt, trimHistoryToTokens } from './storyPrompt.ts';

export interface ModelProfile
{
  id: string;
  name: string;
  kind: ModelServer;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  contextLimits?: ContextLimits;
  contextWindowTokens?: number;
  replyReserveTokens?: number;
  compaction?: CompactionSettings;
}

export const maxModelContextTokens = 1000000000;

export interface Connections
{
  schemaVersion: number;
  epoch: string;
  revision: number;
  mode: 'simulation' | 'local';
  activeProfileId: string;
  profiles: ModelProfile[];
}

export type SaveConnections = Omit<Connections, 'revision'> & { expectedRevision: number };

export function modelError(cause: unknown): string
{
  return cause instanceof ModelError ? cause.message
    : 'The response could not be prepared. Your input is retained. Check Models and try again.';
}

export function readProfile(value: unknown): ModelProfile
{
  if (!isObject(value) || Object.keys(value).some(key => !['id', 'name', 'kind', 'baseUrl', 'model', 'timeoutMs',
    'contextLimits', 'contextWindowTokens', 'replyReserveTokens', 'compaction'].includes(key)) || !isID(value.id)
    || !isModelServer(value.kind)
    || typeof value.name !== 'string' || !value.name.trim() || !value.name.isWellFormed() || [...value.name].length > 80
    || typeof value.model !== 'string' || !value.model.trim() || !value.model.isWellFormed() || [...value.model].length > 200
    || typeof value.baseUrl !== 'string' || !Number.isInteger(value.timeoutMs) || Number(value.timeoutMs) < 1000 || Number(value.timeoutMs) > 300000)
    throw new ModelError('Use a name up to 80 characters, model ID up to 200 characters and timeout from 1 to 300 seconds.');
  if (Object.hasOwn(value, 'contextLimits') && !isContextLimits(value.contextLimits))
    throw new ModelError('The Story context limits are invalid. Check the profile’s character limits.');
  if ((Object.hasOwn(value, 'contextWindowTokens') && (!Number.isInteger(value.contextWindowTokens)
    || Number(value.contextWindowTokens) < 1 || Number(value.contextWindowTokens) > maxModelContextTokens))
    || (Object.hasOwn(value, 'replyReserveTokens') && (!Number.isInteger(value.replyReserveTokens)
      || Number(value.replyReserveTokens) < 0 || Number(value.replyReserveTokens) > (Number(value.contextWindowTokens) || maxModelContextTokens))))
    throw new ModelError('Enter a positive model context limit and a reply allowance within that limit, in whole tokens.');
  if (Object.hasOwn(value, 'compaction') && !validCompaction(value.compaction)) throw new ModelError('Enter valid compaction sizes and percentages.');
  endpointUrl(value.baseUrl);
  return value as unknown as ModelProfile;
}

export function readConnections(value: unknown, epoch: string): Connections
{
  if (!isObject(value) || Object.keys(value).length !== 6 || value.schemaVersion !== schemaVersion || value.epoch !== epoch
    || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0
    || (value.mode !== 'simulation' && value.mode !== 'local') || typeof value.activeProfileId !== 'string'
    || !Array.isArray(value.profiles) || value.profiles.length > 32)
    throw new Error('unsupported_model_settings');
  const profiles = value.profiles.map(readProfile);
  if (new Set(profiles.map(profile => profile.id)).size !== profiles.length
    || (value.mode === 'simulation' && value.activeProfileId !== '')
    || (value.activeProfileId && !profiles.some(profile => profile.id === value.activeProfileId)))
    throw new Error('unsupported_model_settings');
  return value as unknown as Connections;
}

function readUsage(value: unknown): TokenUsage | null
{
  if (!isObject(value)) return null;
  const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : null;
  const prompt = isObject(value.prompt_tokens_details) ? value.prompt_tokens_details : {};
  const completion = isObject(value.completion_tokens_details) ? value.completion_tokens_details : {};
  const cached = count(value.prompt_cache_hit_tokens) ?? count(prompt.cached_tokens);
  const uncached = count(value.prompt_cache_miss_tokens);
  const reasoning = count(completion.reasoning_tokens);
  const cacheWrites = count(prompt.cache_write_tokens);
  const cost = typeof value.cost === 'number' && Number.isFinite(value.cost) && value.cost >= 0 ? value.cost : null;
  const usage = { prompt: count(value.prompt_tokens), completion: count(value.completion_tokens), total: count(value.total_tokens),
    ...(cached === null ? {} : { cached }), ...(uncached === null ? {} : { uncached }),
    ...(reasoning === null ? {} : { reasoning }), ...(cacheWrites === null ? {} : { cacheWrites }), ...(cost === null ? {} : { cost }) };
  return Object.values(usage).some(value => value !== null) ? usage : null;
}

async function readContinuationStream(response: Response, signal: AbortSignal, onProgress: (text: string) => void): Promise<{ text: string; usage: TokenUsage | null }>
{
  const invalid = () => new ModelError('The stream did not contain a complete text continuation. Partial output was discarded. Check the server or uncheck Stream output to request a completed response.');
  if (!response.body) throw invalid();
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let buffer = '';
  let data: string[] = [];
  let event = '';
  let text = '';
  let size = 0;
  let stopped = false;
  let completed = false;
  let skipLF = false;
  let usage: TokenUsage | null = null;
  const cancel = () => { void reader.cancel().catch(() => {}); };

  function dispatch(): void
  {
    if (!data.length) { event = ''; return; }
    const frameEvent = event;
    const payload = data.join('\n');
    data = [];
    event = '';
    if (payload === '[DONE]')
    {
      if (!stopped || (frameEvent && frameEvent !== 'message')) throw invalid();
      plainTextToDocument(text);
      completed = true;
      return;
    }
    const value: unknown = JSON.parse(payload);
    const overflow = contextOverflow(value);
    if (overflow) throw overflow;
    if ((frameEvent && frameEvent !== 'message') || !isObject(value) || value.error || !Array.isArray(value.choices)) throw invalid();
    if (value.usage !== undefined) usage = readUsage(value.usage);
    // Compatible servers may send a final usage-only chunk. It is not prose.
    if (value.choices.length === 0 && stopped && value.usage !== undefined) return;
    if (value.choices.length !== 1 || stopped) throw invalid();
    const choice = value.choices[0];
    const delta = isObject(choice) && isObject(choice.delta) ? choice.delta : null;
    if (!isObject(choice) || choice.index !== 0 || !delta
      || (delta.role !== undefined && delta.role !== 'assistant')
      || delta.tool_calls || delta.function_call || delta.refusal
      || (delta.content !== undefined && delta.content !== null && typeof delta.content !== 'string')
      || (choice.finish_reason !== null && choice.finish_reason !== 'stop')) throw invalid();
    if (typeof delta.content === 'string' && delta.content)
    {
      text += delta.content;
      if (!text.isWellFormed() || text.length > 40000 || [...text].length > 20000) throw invalid();
      onProgress(text);
    }
    stopped = choice.finish_reason === 'stop';
  }

  signal.addEventListener('abort', cancel, { once: true });
  try
  {
    signal.throwIfAborted();
    if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/event-stream') throw invalid();
    while (!completed)
    {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done)
      {
        decoder.decode();
        throw invalid();
      }
      size += value.byteLength;
      if (size > 1048576) throw invalid();
      buffer += decoder.decode(value, { stream: true });
      for (;;)
      {
        if (skipLF && buffer)
        {
          if (buffer[0] === '\n') buffer = buffer.slice(1);
          skipLF = false;
        }
        const boundary = buffer.search(/[\r\n]/);
        if (boundary < 0) break;
        const line = buffer.slice(0, boundary);
        skipLF = buffer[boundary] === '\r';
        buffer = buffer.slice(boundary + 1);
        if (!line) dispatch();
        else
        {
          const colon = line.indexOf(':');
          const field = colon < 0 ? line : line.slice(0, colon);
          const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
          if (field === 'data') data.push(value);
          if (field === 'event') event = value;
        }
        signal.throwIfAborted();
        if (completed) return { text, usage };
      }
    }
    return { text, usage };
  }
  catch (cause)
  {
    signal.throwIfAborted();
    if (cause instanceof ModelError) throw cause;
    throw invalid();
  }
  finally
  {
    signal.removeEventListener('abort', cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function discoverModels(profile: ModelEndpoint & { kind?: ModelProfile['kind'] }, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<string[]>
{
  if (profile.kind === 'ollama') return discoverOllamaModels(profile, signal, fetcher);
  const value = await requestValue(profile, 'models', signal, readJson, undefined, fetcher);
  if (!isObject(value) || !Array.isArray(value.data) || value.data.length > 1000
    || !value.data.every(model => isObject(model) && typeof model.id === 'string' && model.id.trim() && model.id.isWellFormed() && [...model.id].length <= 200))
    throw new ModelError('The model list was not compatible. Enter a model ID manually; generation does not require discovery.');
  return [...new Set(value.data.map(model => model.id as string))];
}

export async function testConnection(profile: ModelEndpoint & Pick<ModelProfile, 'kind' | 'model'>, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<'complete' | 'limited'>
{
  const selected = { ...profile };
  if (!isModelServer(selected.kind))
    throw new ModelError('Choose a supported server type before testing the connection.');
  if (typeof selected.model !== 'string' || !selected.model.trim() || !selected.model.isWellFormed() || [...selected.model].length > 200)
    throw new ModelError('Enter a model ID up to 200 characters before testing the connection. Discovery is optional.');
  if (selected.kind === 'ollama') return testOllamaConnection(selected, signal, fetcher);
  const value = await requestValue(selected, 'chat/completions', signal, readJson, {
    model: selected.model,
    stream: false,
    max_tokens: 32,
    ...(selected.kind === 'llamacpp' ? { chat_template_kwargs: { enable_thinking: false } } : {}),
    messages: [{ role: 'user', content: 'Reply with OK.' }]
  }, fetcher);
  const choice = isObject(value) && !value.error && Array.isArray(value.choices) && value.choices.length === 1 ? value.choices[0] : null;
  const message = isObject(choice) && isObject(choice.message) ? choice.message : null;
  if (!isObject(choice) || (choice.finish_reason !== 'stop' && choice.finish_reason !== 'length') || !message || message.role !== 'assistant'
    || message.tool_calls || message.function_call || message.refusal
    || (message.content !== null && typeof message.content !== 'string')
    || (typeof message.content === 'string' && (!message.content.isWellFormed() || [...message.content].length > 20000)))
    throw new ModelError('The test response was not compatible text. Check the API path, model and server settings. No response was retained.');
  if (choice.finish_reason === 'length') return 'limited';
  if (typeof message.content !== 'string' || !message.content.trim())
    throw new ModelError('The test returned no text. Check the model and server settings; full narration remains untested.');
  return 'complete';
}

export async function generateLocal(profile: ModelProfile, input: GenerationInput, signal: AbortSignal, fetcher: typeof fetch = fetch, onProgress?: (text: string) => void, onDiagnostics?: DiagnosticsObserver, style?: NarrationStyle, authorNotes?: StoryAuthorNotes, loreEntries?: readonly LoreEntry[], memory?: readonly HistoryPart[],
  recoverMemory?: (window: number, budget: number) => Promise<readonly HistoryPart[] | undefined>,
  recall?: { candidates: RecallCandidates; beforeDispatch: () => Promise<void> }): Promise<string>
{
  const selected = structuredClone(readProfile(profile));
  const { messages, sections, lorebook, context, budget, narration, historyParts, recallReport } =
    prepareLocalStoryPrompt(input, style, authorNotes, loreEntries, selected, memory, recall?.candidates);
  const details: GenerationDetails = {
    profileName: selected.name,
    server: selected.kind,
    requestedModel: selected.model,
    streaming: Boolean(onProgress),
    timeoutMs: selected.timeoutMs,
    usage: null,
    ...(style ? { narration } : {}),
    ...(authorNotes ? { authorNotes: { ...authorNotes } } : {}),
    ...(lorebook ? { lorebook } : {}),
    ...(context ? { context } : {}),
    ...(budget ? { budget } : {})
  };
  if (context?.blocked)
  {
    signal.throwIfAborted();
    onDiagnostics?.(details);
    const section = context.blocked;
    throw new ModelError(`The ${contextSectionLabels[section].toLowerCase()} section has ${context.counts[section]} characters and its limit is ${context.limits[section]}. Shorten the text or raise the limit in Models. Your input is retained.`);
  }
  const requests: StoryRequestDetails[] = [];
  const totalHistory = memory?.at(-1)?.end ?? 0;
  const excerpts = recallReport?.excerpts;
  let request: StoryRequestDetails = { messages, ...(excerpts?.length ? { excerpts } : {}), ...(historyParts ? { omittedHistory: omittedHistory(historyParts, totalHistory) } : {}) };
  let receivedProse = false;
  const progress = onProgress && ((text: string) =>
  {
    receivedProse = true;
    onProgress(text);
  });

  for (;;)
  {
    if (recall) await recall.beforeDispatch();
    signal.throwIfAborted();
    const dispatch: typeof fetch = (url, options) =>
    {
      const response = fetcher(url, options);
      requests.push(request);
      onDiagnostics?.({ ...details, requests: [...requests] });
      return response;
    };
    const body = { model: selected.model, stream: Boolean(progress), messages: request.messages };
    try
    {
      const result = selected.kind === 'ollama'
        ? await generateOllama(selected, body, signal, dispatch, progress)
        : await requestValue(selected, 'chat/completions', signal, progress
          ? (response, activeSignal) => readContinuationStream(response, activeSignal, progress)
          : readCompletedContinuation, body, dispatch);
      onDiagnostics?.({ ...details, requests: [...requests], usage: result.usage });
      return result.text;
    }
    catch (cause)
    {
      if (!(cause instanceof ContextOverflowError) || !requests.length) throw cause;
      const counts = cause.counts;
      let next: StoryRequestDetails | undefined;
      let retrySkipped: StoryRequestDetails['retrySkipped'];
      if (requests.length === 1)
      {
        if (receivedProse) retrySkipped = 'partial-response';
        else if (!counts || counts.lowerBound) retrySkipped = 'unknown-overage';
        else
        {
          const inputBudget = Math.max(0, counts.contextWindow - (counts.replyTokens ?? selected.replyReserveTokens ?? 0));
          const historyTrimTarget = Math.max(0, counts.promptTokens - inputBudget) + Math.ceil(inputBudget * .05);
          const remaining = estimatePromptTokens(sections.history) - historyTrimTarget;
          if (inputBudget > 0 && remaining >= 0)
          {
            const recovered = await recoverMemory?.(counts.contextWindow, inputBudget);
            signal.throwIfAborted();
            const characterRoom = selected.contextLimits && selected.contextLimits.history - characterCount(sections.recall);
            const recoveredHistory = recovered && fitHistoryParts(recovered, characterRoom, remaining + historyTrimTarget);
            const fitted = recoveredHistory && estimatePromptTokens(recoveredHistory.text) <= remaining
              && !excerpts?.some(excerpt => recoveredHistory.text.includes(excerpt.text))
              ? recoveredHistory : historyParts ? fitHistoryParts(historyParts, undefined, remaining) : undefined;
            const history = fitted?.text ?? trimHistoryToTokens(sections.history, remaining);
            next = {
              messages: [messages[0], ...storyHistoryMessage(history, sections.recall), messages.at(-1)!],
              ...(excerpts?.length ? { excerpts } : {}),
              historyTrimTarget,
              ...(fitted ? { omittedHistory: omittedHistory(fitted.parts, totalHistory || recovered?.at(-1)?.end || 0) } : {})
            };
          }
          else retrySkipped = 'insufficient-history';
        }
      }
      requests[requests.length - 1] = { ...request, overflow: counts, ...(retrySkipped ? { retrySkipped } : {}) };
      onDiagnostics?.({ ...details, requests: [...requests] });
      if (!next) throw cause;
      signal.throwIfAborted();
      request = next;
    }
  }
}

async function readCompletedContinuation(response: Response, signal: AbortSignal): Promise<{ text: string; usage: TokenUsage | null }>
{
  const value = await readJson(response, signal);
  const overflow = contextOverflow(value);
  if (overflow) throw overflow;
  const choice = isObject(value) && Array.isArray(value.choices) && value.choices.length === 1 ? value.choices[0] : null;
  const message = isObject(choice) && isObject(choice.message) ? choice.message : null;
  if (!isObject(choice) || choice.finish_reason !== 'stop' || !message || message.role !== 'assistant'
    || typeof message.content !== 'string' || message.tool_calls || message.function_call || message.refusal)
    throw new ModelError('The server did not return a complete text continuation. Incomplete output and tool calls were discarded.');
  try { plainTextToDocument(message.content); }
  catch { throw new ModelError('The server returned empty, malformed or oversized prose. No proposal was retained.'); }
  return { text: message.content, usage: isObject(value) ? readUsage(value.usage) : null };
}

export async function generateCompaction(profile: ModelProfile, plan: CompactionPlan, signal: AbortSignal, fetcher: typeof fetch = fetch)
{
  const body = { model: profile.model, stream: false, messages: plan.messages };
  const result = profile.kind === 'ollama'
    ? await generateOllama(profile, { ...body, options: { num_predict: plan.output } }, signal, fetcher)
    : await requestValue(profile, 'chat/completions', signal, readCompletedContinuation, { ...body, max_tokens: plan.output }, fetcher);
  const text = result.text.trim();
  if (characterCount(text) >= plan.sourceCharacters || estimatePromptTokens(text) >= estimatePromptTokens(plan.messages[1].content))
    throw new ModelError('The summary did not reduce the history size.');
  return { text, usage: result.usage };
}

export function localItemInterpreter(profile: ModelProfile): ItemInterpreter
{
  return async (messages, signal) =>
  {
    const body = { model: profile.model, stream: false, messages };
    const result = profile.kind === 'ollama'
      ? await generateOllama(profile, { ...body, options: { num_predict: 1024, temperature: 0 } }, signal, fetch)
      : await requestValue(profile, 'chat/completions', signal, readCompletedContinuation, { ...body, max_tokens: 1024, temperature: 0 });
    return result.text;
  };
}

export async function resolveModelCapacity(profile: ModelProfile, signal: AbortSignal, fetcher: typeof fetch = fetch):
  Promise<{ window: number | undefined; source: string; maxOutput?: number }>
{
  const manual = profile.contextWindowTokens;
  let discovered: number | undefined;
  let maxOutput: number | undefined;
  try
  {
    const flashMetadata = profile.kind === 'custom' && profile.model === 'deepseek-flash';
    if (profile.kind === 'ollama' || profile.kind === 'vllm' || flashMetadata)
    {
      const ollama = profile.kind === 'ollama';
      const value = await requestValue({ ...profile, timeoutMs: Math.min(2500, profile.timeoutMs) },
        ollama ? 'ps' : 'models', signal, readJson, undefined, fetcher);
      const models = isObject(value) ? (ollama ? value.models : value.data) : null;
      if (Array.isArray(models))
      {
        const matching = models.filter(entry => isObject(entry) && (ollama ? entry.name : entry.id) === profile.model);
        const model = matching.length === 1 ? matching[0] : undefined;
        const capacity = ollama ? model?.context_length : model?.max_model_len ?? model?.context_window;
        if (Number.isSafeInteger(capacity) && capacity > 0 && capacity <= maxModelContextTokens) discovered = capacity;
        const output = model?.max_output_tokens;
        if (Number.isSafeInteger(output) && output > 0 && output <= maxModelContextTokens) maxOutput = output;
      }
    }
  }
  catch { signal.throwIfAborted(); }
  const source = discovered !== undefined && (manual === undefined || discovered < manual)
    ? { window: discovered, source: 'Endpoint' } : { window: manual, source: manual === undefined ? 'Unknown' : 'Saved limit' };
  return maxOutput === undefined ? source : { ...source, maxOutput };
}
