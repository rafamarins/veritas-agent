import policy from './guide/edge-policy.json' with { type: 'json' };
import { askPython } from './python-agent.ts';
import { answerPublicIntent } from './answer-cache.ts';
import { matchCacheIntent } from './cache-intents.ts';
import { dailyChatPause } from './chat-availability.ts';

import { parseChat, parseFeedback, previousTurn, problem, readBody } from './request.ts';
import type { Answer, CallOptions, Env, Metric, PublicReply, Reply } from './types.ts';

const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(value, {
    status,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
const requestFailed = 'Could not finish this request. Try again shortly.';

function streamReply(request: Request, complete: (options: CallOptions) => Promise<PublicReply>) {
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const connection = new AbortController();
  const signal = AbortSignal.any([request.signal, connection.signal]);
  const stop = () => writer.abort(signal.reason).catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  writer.closed.catch(() => connection.abort());
  const write = (event: unknown) =>
    writer.write(encoder.encode(JSON.stringify(event) + '\n'));

  async function send() {
    try {
      const reply = await complete({
        onText: (text) => write({ type: 'delta', text }),
        signal,
      });
      await write({ type: 'done', reply });
    } catch {
      if (!signal.aborted) await write({ type: 'error', error: requestFailed });
    } finally {
      signal.removeEventListener('abort', stop);
      await writer.close();
    }
  }
  send().catch(stop);
  return new Response(readable, {
    headers: {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-content-type-options': 'nosniff',
      vary: 'Accept',
    },
  });
}

const scopeRules = policy.scope.map(({ patterns, answer }) => ({
  patterns: patterns.map((pattern) => new RegExp(pattern, 'iu')),
  answer,
}));

function scopeFor(question: string): Reply | null {
  const rule = scopeRules.find(({ patterns }) => patterns.every((pattern) => pattern.test(question)));
  return rule ? { mode: 'scope', answer: rule.answer, citations: [] } : null;
}

export async function handleRequest(request: Request, env: Env, ctx?: ExecutionContext) {
  const url = new URL(request.url);
  const feedback = url.pathname === '/api/feedback';
  if (!feedback && url.pathname !== '/api/chat')
    return problem('Unknown route.', 404);
  if (request.method !== 'POST')
    return problem('Use POST.', 405, { allow: 'POST' });
  const origin = request.headers.get('origin');
  if (
    (origin && origin !== url.origin) ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    return problem('Use this site to send the message.', 403);
  // The edge supplies this header. The local proxy shares one development allowance.
  const client = request.headers.get('cf-connecting-ip') || 'local';
  try {
    const { success } = await env.REQUEST_LIMIT.limit({
      key: (feedback ? 'vote:' : 'chat:') + client,
    });
    if (!success)
      return problem('Too many requests. Try again in a minute.', 429, {
        'retry-after': '60',
      });
    const input = await readBody(request);
    const store = env.QUALITY.getByName('veritas');
    if (feedback) {
      const { receipt, vote } = parseFeedback(input);
      return (await store.vote(receipt, vote))
        ? json({ vote })
        : problem('Voting has closed for this answer.', 404);
    }
    const { question, history, cache } = parseChat(input);
    const scope = scopeFor(question);
    const intent = !scope && cache !== 'bypass' ? matchCacheIntent(question, history) : null;
    let topic = intent?.topic ?? null;
    const { allowed, style, policies } = await store.reserve(topic, !scope && !intent);
    if (!allowed) {
      const { message, availability } = dailyChatPause();
      return json({ error: message, availability }, 429);
    }
    const day = new Date().toISOString().slice(0, 10);
    function onMetric(event: Metric) {
      ctx?.waitUntil(store.countCacheEvent(day, event).catch(() => {
        console.warn('Cache metric could not be recorded', event);
      }));
    }

    async function complete({ signal, onText }: CallOptions): Promise<PublicReply> {
      signal.throwIfAborted();
      const options = { signal, onText, onMetric };
      let reply: Answer | null = intent ? await answerPublicIntent(env, store, intent, style, options) : null;
      if (!reply) {
        onMetric('bypass');
        const result = scope ? { reply: scope, topic: null } : await askPython(env, {
          question, history: history.map(previousTurn), style, policies,
        }, options);
        // Explicitly private turns must not influence topic review or FAQ counts.
        topic = cache === 'bypass' ? null : result.topic;
        reply = { ...result.reply, cacheStatus: 'bypass' };
      }
      signal.throwIfAborted();
      const receipt = await store.record(topic, reply.cacheStatus === 'hit' ? 'cached' : reply.mode);
      return { ...reply, receipt };
    }
    if (request.headers.get('accept')?.includes('application/x-ndjson'))
      return streamReply(request, complete);
    return json(await complete({ signal: request.signal }), 200, {
      vary: 'Accept',
    });
  } catch (error) {
    if (error instanceof Response) return error;
    return problem(requestFailed, 503);
  }
}
