// Private transport for the Python agent. Public receipts stay in the Worker.
import { limits, type AskRequest, type ReviewRequest } from '../pages/client/contracts.ts';
import { lines } from '../pages/client/lines.ts';
import { dailyChatPause } from './chat-availability.ts';
import { isObject, type Env, type CallOptions, type Citation, type Reply, type Quote } from './types.ts';

function localEndpoint(origin: string | undefined, path: string) {
  const url = new URL(path, origin);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.username || url.password)
    throw Error('The local Python agent must be on loopback.');
  return url;
}

export function postAgent(env: Env, path: '/answer', input: AskRequest, signal: AbortSignal): Promise<Response>;
export function postAgent(env: Env, path: '/review', input: ReviewRequest, signal: AbortSignal): Promise<Response>;
export function postAgent(env: Env, path: string, input: AskRequest | ReviewRequest, signal: AbortSignal) {
  const init: RequestInit = {
    method: 'POST', redirect: 'manual', signal,
    headers: { 'content-type': 'application/json', 'x-veritas-worker': '1' },
    body: JSON.stringify(input),
  };
  return env.PYTHON_AGENT
    ? env.PYTHON_AGENT.fetch('http://localhost' + path, init)
    : fetch(localEndpoint(env.PYTHON_AGENT_URL, path), init);
}

export async function pythonRevision(binding: Fetcher, signal: AbortSignal) {
  const response = await binding.fetch('http://localhost/revision', {
    method: 'GET', redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    headers: { 'x-veritas-worker': '1' },
  });
  if (!response.ok) return null;
  const data: unknown = await response.json();
  return isObject(data) && typeof data.revision === 'string' && data.revision.trim()
    ? data.revision : null;
}

function isQuote(value: unknown): value is Quote {
  return isObject(value) && typeof value.quote === 'string' &&
    (value.section === undefined || typeof value.section === 'string') &&
    (value.shortened === undefined || typeof value.shortened === 'boolean');
}

function isCitation(value: unknown): value is Citation {
  return isObject(value) && typeof value.kind === 'string' && typeof value.sourceId === 'string' &&
    ['publisher', 'title', 'url', 'checkedOn'].every(key =>
      value[key] === undefined || typeof value[key] === 'string') &&
    (value.additionalQuotes === undefined ||
      (Array.isArray(value.additionalQuotes) && value.additionalQuotes.every(isQuote))) &&
    isQuote(value);
}

export function isReply(value: unknown): value is Reply {
  return isObject(value) && typeof value.answer === 'string' && !!value.answer.trim() &&
    (value.mode === 'assistant' || value.mode === 'sources' || value.mode === 'insufficient') &&
    Array.isArray(value.citations) && value.citations.length <= limits.citations &&
    value.citations.every(isCitation) && value.availability === undefined;
}

export async function askPython(env: Env, input: AskRequest, { signal, onText, onMetric }: CallOptions) {
  const connection = AbortSignal.any([signal, AbortSignal.timeout(130000)]);
  const response = await postAgent(env, '/answer', { ...input, stream: Boolean(onText) }, connection);
  if (!response.ok) {
    console.warn('Python agent returned HTTP', response.status);
    throw Error('Python agent unavailable.');
  }
  for await (const line of lines(response.body, connection)) {
    const event: unknown = JSON.parse(line);
    if (!isObject(event)) throw Error('Invalid Python agent response.');
    if (event.type === 'model_call') onMetric?.('model_call');
    else if (event.type === 'delta' && typeof event.text === 'string') await onText?.(event.text);
    else if (event.type === 'done' && isReply(event.reply)) {
      const { mode, answer, citations } = event.reply;
      const reply: Reply = { mode, answer, citations };
      if (event.providerQuotaExceeded === true && mode === 'sources') {
        const { message, availability } = dailyChatPause();
        reply.answer = message;
        reply.availability = availability;
      }
      const topic = typeof event.topic === 'string' ? event.topic : null;
      const revision = typeof event.revision === 'string' ? event.revision : undefined;
      return { reply, topic, revision };
    } else throw Error('Invalid Python agent response.');
  }
  throw Error('Incomplete Python agent response.');
}
