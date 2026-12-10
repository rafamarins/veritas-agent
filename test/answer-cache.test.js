import assert from 'node:assert/strict';
import test from 'node:test';
import { handleRequest } from '../src/http.js';
import { readChat } from '../pages/public/stream.js';
import answers from '../src/guide/answers.json' with { type: 'json' };

const canonical = answers.find((entry) => entry.id === 'settlement-1');
const paraphrase = 'What is the settlement day process?';
const settlementText = 'Confirm the settlement arrangements with your lawyer.';

function fixture() {
  const entries = new Map();
  const calls = [];
  const records = [];
  const budget = { allowed: true, style: 'standard' };
  const store = {
    reserve: () => budget,
    record(topic, mode) {
      records.push([topic, mode]);
      return crypto.randomUUID();
    },
    readCachedAnswer: (key, revision) => entries.get(revision + key),
    writeCachedAnswer: (key, revision, reply) => entries.set(revision + key, reply),
  };
  const env = {
    CF_VERSION_METADATA: { id: 'deployment-one' },
    REQUEST_LIMIT: { limit: async () => ({ success: true }) },
    QUALITY: { getByName: () => store },
    AI: { async run(_, request) {
      const input = JSON.parse(request.messages[1].content);
      calls.push(input);
      const source = input.sources.find((s) => s.publisher === 'Settled' && /Planning for settlement/i.test(s.title)) ?? input.sources[0];
      return { response: JSON.stringify({ answer: settlementText, sources: [source.key] }) };
    } },
  };
  const send = (question, extra = {}, stream = false, ctx) => handleRequest(new Request('https://veritas.example/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: stream ? 'application/x-ndjson' : 'application/json' },
    body: JSON.stringify({ question, ...extra }),
  }), env, ctx);
  return { send, env, store, calls, entries, records, budget };
}

test('a paraphrase warms the canonical public answer, then a streamed hit avoids inference and gets its own receipt', async () => {
  const { send, calls, records, entries } = fixture();
  const first = await (await send(paraphrase)).json();
  assert.equal(first.cacheStatus, 'miss');
  assert.equal(calls[0].question, canonical.question);
  assert.deepEqual(calls[0].previous, []);
  assert.equal(entries.size, 1);
  const deltas = [];
  const hit = await readChat((await send(canonical.question, {}, true)).body, (delta) => deltas.push(delta));
  assert.equal(hit.cacheStatus, 'hit');
  assert.equal(hit.mode, 'assistant');
  assert.equal(deltas.join(''), first.answer);
  assert.deepEqual(hit.citations, first.citations);
  assert.notEqual(first.receipt, hit.receipt);
  assert.deepEqual(records, [[canonical.id, 'assistant'], [canonical.id, 'cached']]);
  assert.equal(calls.length, 1);
});

test('history, personal details, scope and explicit bypass never consume or populate a shared answer', async () => {
  const { send, calls, entries } = fixture();
  await send(paraphrase);
  const history = [{ id: crypto.randomUUID(), question: 'My fictional lawyer is Jo.', answer: 'Understood.', sourceIds: [] }];
  for (const [question, extra] of [
    [canonical.question, { history }],
    [canonical.question + ' My keys were withheld yesterday.', {}],
    [paraphrase, { cache: 'bypass' }],
  ]) {
    const reply = await (await send(question, extra)).json();
    assert.equal(reply.cacheStatus, 'bypass');
    assert.equal(calls.at(-1).question, question);
  }
  const scope = await (await send('Please email my lawyer about settlement.')).json();
  assert.equal(scope.mode, 'scope');
  assert.equal(scope.cacheStatus, 'bypass');
  assert.equal(entries.size, 1);
  assert.equal(calls.length, 4);
});

test('changed style or deployment misses, and warm entries still respect request limits', async () => {
  const { send, calls, env, budget } = fixture();
  await send(paraphrase);
  budget.style = 'source-first';
  assert.equal((await (await send(paraphrase)).json()).cacheStatus, 'miss');
  env.CF_VERSION_METADATA.id = 'deployment-two';
  assert.equal((await (await send(paraphrase)).json()).cacheStatus, 'miss');
  budget.allowed = false;
  assert.equal((await send(paraphrase)).status, 429);
  budget.allowed = true;
  env.REQUEST_LIMIT.limit = async () => ({ success: false });
  assert.equal((await send(paraphrase)).status, 429);
  assert.equal(calls.length, 3);
});

test('an unavailable cache still permits inference; failed inference never populates the cache', async () => {
  const { send, calls, env, entries, store } = fixture();
  store.readCachedAnswer = () => { throw Error('cache unavailable'); };
  store.writeCachedAnswer = () => { throw Error('cache unavailable'); };
  assert.equal((await (await send(paraphrase)).json()).mode, 'assistant');
  assert.equal(calls.length, 1);
  let writes = 0;
  store.writeCachedAnswer = () => { writes++; };
  env.AI.run = async () => { throw Error('model unavailable'); };
  assert.equal((await (await send(paraphrase)).json()).mode, 'sources');
  env.AI.run = async () => ({ response: JSON.stringify({ answer: 'Insufficient evidence.', sources: [] }) });
  assert.equal((await (await send(paraphrase)).json()).mode, 'insufficient');
  assert.equal(writes, 0);
  assert.equal(entries.size, 0);
});

test('a generated answer must cite the intended public reference before it can be reused', async () => {
  const { send, env, entries } = fixture();
  env.AI.run = async (_, request) => {
    const { sources } = JSON.parse(request.messages[1].content);
    const other = sources.find((s) => s.kind === 'reference' && !/Planning for settlement/i.test(s.title));
    assert.ok(other);
    return { response: JSON.stringify({ answer: 'Consult your lawyer.', sources: [other.key] }) };
  };
  const reply = await (await send(paraphrase)).json();
  assert.equal(reply.mode, 'assistant');
  assert.equal(reply.cacheStatus, 'miss');
  assert.ok(reply.citations.every((c) => c.url !== canonical.url));
  assert.equal(entries.size, 0);
});

test('Workers AI attempts count even when inference fails; rejected requests do not count', async () => {
  const { send, env, budget, store } = fixture();
  const writes = [], events = [];
  const ctx = { waitUntil(write) { writes.push(write); } };
  store.countCacheEvent = async (day, event) => {
    events.push({ day, event });
  };
  let attempts = 0;
  env.AI.run = async () => { attempts++; throw Error('temporarily unavailable'); };
  const sendQuestion = () => send(canonical.question, {}, false, ctx);
  const reply = await (await sendQuestion()).json();
  assert.equal(reply.mode, 'sources');
  budget.allowed = false;
  assert.equal((await sendQuestion()).status, 429);
  await Promise.all(writes);
  assert.deepEqual(events.map(({ event }) => event), ['miss', 'model_call']);
  assert.match(events[0].day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(events[0].day, events[1].day);
  assert.equal(attempts, 1);
});
