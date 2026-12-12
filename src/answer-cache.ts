import { askPython, pythonRevision } from './python-agent.ts';

import type { Answer, CallOptions, Env, Reply, Style } from './types.ts';
import type { Intent } from './cache-intents.ts';
import type { VeritasQuality } from './quality-store.ts';

let localRevision: string | undefined;

function reusable(reply: Reply | null, intent: Intent): reply is Reply {
  return reply?.mode === 'assistant' && reply.citations?.length > 0 &&
    reply.citations.every((c) => c.kind === 'reference' && c.quote && c.checkedOn) &&
    reply.citations.some((c) => c.url === intent.sourceUrl);
}

export async function answerPublicIntent(
  env: Env, store: DurableObjectStub<VeritasQuality>, intent: Intent,
  style: Style = 'standard', options: CallOptions,
): Promise<Answer | null> {
  const key = [intent.topic, intent.locale, style].join('/');
  let revision, agentRevision, cached;
  try {
    if (env.PYTHON_AGENT) {
      const edgeRevision = env.CF_VERSION_METADATA?.id;
      if (!edgeRevision) return null;
      agentRevision = await pythonRevision(env.PYTHON_AGENT, options.signal);
      options.signal.throwIfAborted();
      if (!agentRevision) return null;
      revision = [edgeRevision, agentRevision].join(':');
    } else {
      // A local preview and its model share the lifetime of the dev process.
      localRevision ??= crypto.randomUUID();
      revision = [localRevision, env.PYTHON_AGENT_URL, env.OLLAMA_MODEL ?? 'local'].join(':');
    }
    cached = await store.readCachedAnswer(key, revision);
  } catch {
    options.signal.throwIfAborted();
    console.warn('Answer cache lookup unavailable');
    return null;
  }
  options.signal.throwIfAborted();
  if (reusable(cached, intent)) {
    options.onMetric?.('hit');
    await options.onText?.(cached.answer);
    return { ...cached, cacheStatus: 'hit' };
  }

  options.onMetric?.('miss');
  // Only the public guide's own question can populate the shared cache.
  const { reply, revision: answeredBy } = await askPython(env, { question: intent.question, history: [], style }, options);
  options.signal.throwIfAborted();
  // A rolling deployment may route the probe and answer to different releases.
  if ((!env.PYTHON_AGENT || agentRevision === answeredBy) && reusable(reply, intent)) {
    try {
      await store.writeCachedAnswer(key, revision, reply);
    } catch {
      console.warn('Answer cache write unavailable');
    }
  }
  return { ...reply, cacheStatus: 'miss' };
}
