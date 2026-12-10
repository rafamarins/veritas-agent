import { ask } from './assistant.js';
import { contextFor } from './retrieval.js';

let localRevision;

function revisionFor(env) {
  // Local previews have no deployed version. A restart or model switch goes cold.
  if (!env.OLLAMA_URL && env.CF_VERSION_METADATA?.id) return env.CF_VERSION_METADATA.id;
  localRevision ??= crypto.randomUUID();
  return localRevision + ':' + (env.OLLAMA_MODEL ?? 'local');
}

function reusable(reply, intent) {
  return reply?.mode === 'assistant' && reply.citations?.length > 0 &&
    reply.citations.every((c) => c.kind === 'reference' && c.quote && c.checkedOn) &&
    reply.citations.some((c) => c.url === intent.sourceUrl);
}

export async function answerPublicIntent(env, store, intent, style = 'standard', options) {
  const key = [intent.topic, intent.locale, style].join('/');
  const revision = revisionFor(env);
  let cached;
  try {
    cached = await store.readCachedAnswer(key, revision);
  } catch {
    console.warn('Answer cache read unavailable');
  }
  options.signal.throwIfAborted();
  if (reusable(cached, intent)) {
    options.onMetric?.('hit');
    await options.onText?.(cached.answer);
    return { ...cached, cacheStatus: 'hit' };
  }

  options.onMetric?.('miss');
  // Only the public guide's own question can populate the shared cache.
  const context = contextFor([], intent.question);
  const reply = await ask(env, context, style, options);
  options.signal.throwIfAborted();
  if (reusable(reply, intent)) {
    try {
      await store.writeCachedAnswer(key, revision, reply);
    } catch {
      console.warn('Answer cache write unavailable');
    }
  }
  return { ...reply, cacheStatus: 'miss' };
}
