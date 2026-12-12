// Private transport for the Python agent. The Worker owns admission,
// shared storage and the public response (including the anonymous receipt).
import { dailyChatPause } from './chat-availability.js';
import { lines } from '../pages/public/stream.js';

function localEndpoint(origin, path) {
  const url = new URL(path, origin);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.username || url.password)
    throw Error('The local Python agent must be on loopback.');
  return url;
}

export function postAgent(env, path, input, signal) {
  const init = {
    method: 'POST', redirect: 'manual', signal,
    headers: { 'content-type': 'application/json', 'x-veritas-worker': '1' },
    body: JSON.stringify(input),
  };
  return env.PYTHON_AGENT
    ? env.PYTHON_AGENT.fetch('http://localhost' + path, init)
    : fetch(localEndpoint(env.PYTHON_AGENT_URL, path), init);
}

// Revision probes carry no buyer data and never run the model.
export async function pythonRevision(binding, signal) {
  const response = await binding.fetch('http://localhost/revision', {
    method: 'GET', redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    headers: { 'x-veritas-worker': '1' },
  });
  if (!response.ok) return null;
  const { revision } = await response.json();
  return typeof revision === 'string' && revision.trim() ? revision : null;
}

export async function askPython(env, input, { signal, onText, onMetric } = {}) {
  const timeout = AbortSignal.timeout(130000);
  const connection = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await postAgent(env, '/answer', { ...input, stream: Boolean(onText) }, connection);
  if (!response.ok) {
    console.warn('Python agent returned HTTP', response.status);
    throw Error('Python agent unavailable.');
  }
  for await (const line of lines(response.body, connection)) {
    const event = JSON.parse(line);
    if (event.type === 'model_call') onMetric?.('model_call');
    else if (event.type === 'delta' && typeof event.text === 'string') await onText?.(event.text);
    else if (event.type === 'done' && event.reply?.answer && Array.isArray(event.reply.citations)) {
      if (event.providerQuotaExceeded === true && event.reply.mode === 'sources') {
        const { message, availability } = dailyChatPause();
        event.reply = { ...event.reply, answer: message, availability };
      }
      return event;
    } else throw Error('Invalid Python agent response.');
  }
  throw Error('Incomplete Python agent response.');
}
