// Private transport for the local Python agent. The Worker owns admission,
// shared storage and the public response (including the anonymous receipt).
import { lines } from '../pages/public/stream.js';

function localEndpoint(origin) {
  const url = new URL('/answer', origin);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) ||
      url.username || url.password)
    throw Error('The local Python agent must be on loopback.');
  return url;
}

export async function askPython(env, input, { signal, onText, onMetric } = {}) {
  const timeout = AbortSignal.timeout(130000);
  const connection = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const init = {
    method: 'POST', redirect: 'manual', signal: connection,
    headers: { 'content-type': 'application/json', 'x-veritas-worker': '1' },
    body: JSON.stringify({ ...input, stream: Boolean(onText) }),
  };
  const response = env.PYTHON_AGENT
    ? await env.PYTHON_AGENT.fetch('http://localhost/answer', init)
    : await fetch(localEndpoint(env.PYTHON_AGENT_URL), init);
  if (!response.ok) {
    console.warn('Python agent returned HTTP', response.status);
    throw Error('Python agent unavailable.');
  }
  for await (const line of lines(response.body, connection)) {
    const event = JSON.parse(line);
    if (event.type === 'model_call') onMetric?.('model_call');
    else if (event.type === 'delta' && typeof event.text === 'string') await onText?.(event.text);
    else if (event.type === 'done' && event.reply?.answer && Array.isArray(event.reply.citations))
      return event;
    else throw Error('Invalid Python agent response.');
  }
  throw Error('Incomplete Python agent response.');
}
