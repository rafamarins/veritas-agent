import { required, type AgentInit, type TestContext } from './worker-fixture.ts';
import type { PublicReply, Reply, Style } from '../src/types.ts';
import type { AskRequest } from '../pages/client/contracts.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { handleRequest } from './worker-fixture.ts';
import { readChat } from '../pages/client/stream.ts';
import answers from '../src/guide/answers.json' with { type: 'json' };

const canonical = required(answers.find((entry) => entry.id === 'settlement-1'));
const paraphrase = 'What is the settlement day process?';
const settlementText = 'Confirm the settlement arrangements with your lawyer.';

function agentResponse(mode = 'assistant', url = canonical.url, revision = 'agent-one') {
  const citations = mode === 'insufficient' ? [] : [{
    sourceId: 'ref-1', kind: 'reference', url, checkedOn: '2026-01-01', quote: settlementText,
  }];
  return new Response([
    { type: 'model_call' },
    { type: 'done', topic: canonical.id, revision, reply: { mode, answer: settlementText, citations } },
  ].map((value) => JSON.stringify(value)).join('\n'));
}

function fixture() {
  const entries = new Map<string, Reply>();
  const calls: AskRequest[] = [];
  const records: unknown[][] = [];
  const budget: {allowed: boolean; style: Style} = { allowed: true, style: 'standard' };
  const store = {
    reserve: () => budget,
    record(topic: string | null, mode: string) {
      records.push([topic, mode]);
      return crypto.randomUUID();
    },
    readCachedAnswer: (key: string, revision: string): Reply | null | undefined | void => entries.get(revision + key),
    countCacheEvent: async (_day: string, _event: string) => {},
    writeCachedAnswer: (key: string, revision: string, reply: Reply): void => { entries.set(revision + key, reply); },
  };
  const agent = {
    revision: 'agent-one',
    probes: 0,
    probe() { return Response.json({ revision: this.revision }); },
    answer() { return agentResponse('assistant', canonical.url, this.revision); },
  };
  const env = {
    CF_VERSION_METADATA: { id: 'deployment-one' },
    REQUEST_LIMIT: { limit: async () => ({ success: true }) },
    QUALITY: { getByName: () => store },
    PYTHON_AGENT: { async fetch(url: string, init: AgentInit) {
      if (url === 'http://localhost/revision') {
        assert.equal(init.method, 'GET');
        assert.equal(init.headers['x-veritas-worker'], '1');
        assert.equal(init.body, undefined);
        agent.probes++;
        return agent.probe();
      }
      assert.equal(url, 'http://localhost/answer');
      calls.push(JSON.parse(init.body));
      return agent.answer();
    } },
  };
  const send = (question: string, extra = {}, stream = false, ctx?: TestContext) => handleRequest(new Request('https://veritas.example/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: stream ? 'application/x-ndjson' : 'application/json' },
    body: JSON.stringify({ question, ...extra }),
  }), env, ctx);
  return { send, env, store, calls, entries, records, budget, agent };
}

test('a paraphrase warms the canonical public answer, then a streamed hit avoids inference and gets its own receipt', async () => {
  const { send, calls, records, entries } = fixture();
  const first = await (await send(paraphrase)).json<PublicReply>();
  assert.equal(first.cacheStatus, 'miss');
  assert.equal(calls[0].question, canonical.question);
  assert.deepEqual(calls[0].history, []);
  assert.equal(entries.size, 1);
  const deltas: string[] = [];
  const hit = await readChat((await send(canonical.question, {}, true)).body, (delta) => deltas.push(delta));
  assert.ok('cacheStatus' in hit);
  assert.equal(hit.cacheStatus, 'hit');
  assert.equal(hit.mode, 'assistant');
  assert.equal(deltas.join(''), first.answer);
  assert.deepEqual(hit.citations, first.citations);
  assert.notEqual(first.receipt, hit.receipt);
  assert.deepEqual(records, [[canonical.id, 'assistant'], [canonical.id, 'cached']]);
  assert.equal(calls.length, 1);
});

test('history, personal details, scope and explicit bypass never consume or populate a shared answer', async () => {
  const { send, calls, entries, agent, records } = fixture();
  await send(paraphrase);
  const history = [{ id: crypto.randomUUID(), question: 'My fictional lawyer is Jo.', answer: 'Understood.', sourceIds: [] }];
  for (const [question, extra] of [
    [canonical.question, { history }],
    [canonical.question + ' My keys were withheld yesterday.', {}],
    [paraphrase, { cache: 'bypass' }],
  ] satisfies [string, object][]) {
    const reply = await (await send(question, extra)).json<PublicReply>();
    assert.equal(reply.cacheStatus, 'bypass');
    assert.equal(required(calls.at(-1)).question, question);
  }
  assert.deepEqual(records.at(-1), [null, 'assistant'], 'explicit bypass excludes topic review');
  const scope = await (await send('Please email my lawyer about settlement.')).json<PublicReply>();
  assert.equal(scope.mode, 'scope');
  assert.equal(scope.cacheStatus, 'bypass');
  assert.equal(entries.size, 1);
  assert.equal(calls.length, 4);
  assert.equal(agent.probes, 1);
});

test('changed style or deployment misses, and warm entries still respect request limits', async () => {
  const { send, calls, env, budget, agent } = fixture();
  await send(paraphrase);
  budget.style = 'source-first';
  assert.equal((await (await send(paraphrase)).json<PublicReply>()).cacheStatus, 'miss');
  env.CF_VERSION_METADATA.id = 'deployment-two';
  assert.equal((await (await send(paraphrase)).json<PublicReply>()).cacheStatus, 'miss');
  agent.revision = 'agent-two';
  assert.equal((await (await send(paraphrase)).json<PublicReply>()).cacheStatus, 'miss');
  budget.allowed = false;
  assert.equal((await send(paraphrase)).status, 429);
  budget.allowed = true;
  env.REQUEST_LIMIT.limit = async () => ({ success: false });
  assert.equal((await send(paraphrase)).status, 429);
  assert.equal(calls.length, 4);
  assert.equal(agent.probes, 4); // Budget and rate-limit rejections skipped the probe.
});

test('an unavailable cache still permits inference; failed inference never populates the cache', async () => {
  const { send, calls, agent, entries, store } = fixture();
  store.readCachedAnswer = () => { throw Error('cache unavailable'); };
  store.writeCachedAnswer = () => { throw Error('cache unavailable'); };
  const bypass = await (await send(paraphrase)).json<PublicReply>();
  assert.equal(bypass.mode, 'assistant');
  assert.equal(bypass.cacheStatus, 'bypass');
  assert.equal(calls[0].question, paraphrase);
  store.readCachedAnswer = () => null;
  assert.equal(calls.length, 1);
  let writes = 0;
  store.writeCachedAnswer = () => { writes++; };
  agent.answer = () => agentResponse('sources');
  assert.equal((await (await send(paraphrase)).json<PublicReply>()).mode, 'sources');
  agent.answer = () => agentResponse('insufficient');
  assert.equal((await (await send(paraphrase)).json<PublicReply>()).mode, 'insufficient');
  assert.equal(writes, 0);
  assert.equal(entries.size, 0);
});

test('a generated answer must cite the intended public reference before it can be reused', async () => {
  const { send, agent, entries } = fixture();
  agent.answer = () => agentResponse('assistant', 'https://example.org/unrelated');
  const reply = await (await send(paraphrase)).json<PublicReply>();
  assert.equal(reply.mode, 'assistant');
  assert.equal(reply.cacheStatus, 'miss');
  assert.ok(reply.citations.every((c) => c.url !== canonical.url));
  assert.equal(entries.size, 0);
});

test('Python model attempts count even when inference fails; rejected requests do not count', async () => {
  const { send, agent, budget, store } = fixture();
  const writes: Promise<unknown>[] = [], events: { day: string; event: string }[] = [];
  const ctx = { waitUntil(write: Promise<unknown>) { writes.push(write); } };
  store.countCacheEvent = async (day, event) => {
    events.push({ day, event });
  };
  let attempts = 0;
  agent.answer = () => { attempts++; return agentResponse('sources'); };
  const sendQuestion = () => send(canonical.question, {}, false, ctx);
  const reply = await (await sendQuestion()).json<PublicReply>();
  assert.equal(reply.mode, 'sources');
  budget.allowed = false;
  assert.equal((await sendQuestion()).status, 429);
  await Promise.all(writes);
  assert.deepEqual(events.map(({ event }) => event), ['miss', 'model_call']);
  assert.match(events[0].day, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(events[0].day, events[1].day);
  assert.equal(attempts, 1);
});

test('an unavailable revision bypasses the cache and uses the original buyer question', async () => {
  const { send, calls, entries, agent, store } = fixture();
  const metrics: string[] = [];
  store.countCacheEvent = async (_, event) => { metrics.push(event); };
  const ctx = { waitUntil() {} };
  let reads = 0;
  store.readCachedAnswer = () => { reads++; };
  for (const probe of [
    () => new Response(null, { status: 503 }),
    () => Response.json({ revision: '  ' }),
    () => new Response('invalid JSON'),
    () => { throw Error('binding unavailable'); },
  ]) {
    agent.probe = probe;
    const reply = await (await send(paraphrase, {}, false, ctx)).json<PublicReply>();
    assert.equal(reply.cacheStatus, 'bypass');
    assert.equal(required(calls.at(-1)).question, paraphrase);
    assert.ok(reply.receipt);
  }
  assert.equal(reads, 0);
  assert.equal(entries.size, 0);
  assert.deepEqual(metrics, Array(4).fill(['bypass', 'model_call']).flat());
});

test('a miss racing a backend release returns the answer without warming the old revision', async () => {
  const { send, agent, entries } = fixture();
  agent.answer = () => agentResponse('assistant', canonical.url, 'agent-two');
  const reply = await (await send(paraphrase)).json<PublicReply>();
  assert.equal(reply.cacheStatus, 'miss');
  assert.equal(reply.answer, settlementText);
  assert.equal(entries.size, 0);
  agent.revision = 'agent-two';
  assert.equal((await (await send(paraphrase)).json<PublicReply>()).cacheStatus, 'miss');
  assert.equal((await (await send(paraphrase)).json<PublicReply>()).cacheStatus, 'hit');
});
