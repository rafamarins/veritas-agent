import assert from 'node:assert/strict';
import test from 'node:test';
import { runDailyMaintenance } from '../src/review.js';
import { reviewQuestions } from '../src/retrieval.js';
import { handleRequest } from '../src/http.js';

test('a bound Python agent receives policies only after admission and keeps evidence off the public reply', async () => {
  let admitted = false;
  const topic = 'inspect-1';
  const metrics = [];
  const store = {
    reserve: async (_, needsPolicies) => {
      assert.equal(needsPolicies, true);
      admitted = true;
      return { allowed: true, policies: { [topic]: 'source-first' } };
    },
    record: async (id, mode) => {
      assert.deepEqual([id, mode], [topic, 'assistant']);
      return crypto.randomUUID();
    },
    countCacheEvent: async (_, event) => metrics.push(event),
  };
  const env = {
    QUALITY: { getByName: () => store }, REQUEST_LIMIT: { limit: () => ({ success: true }) },
    PYTHON_AGENT: { async fetch(url, init) {
      assert.equal(admitted, true);
      assert.equal(url, 'http://localhost/answer');
      const input = JSON.parse(init.body);
      assert.deepEqual(input.policies, { [topic]: 'source-first' });
      assert.deepEqual(input.history, []);
      assert.equal(input.include_evidence, false);
      const reply = { mode: 'assistant', answer: 'Fictional reply.', citations: [] };
      return new Response([
        { type: 'model_call' }, { type: 'done', topic, reply, sources: ['private'] },
      ].map((value) => JSON.stringify(value)).join('\n'));
    } },
  };
  const response = await handleRequest(new Request('https://example.test/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'What happens on settlement day?' }),
  }), env, { waitUntil() {} });
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.cacheStatus, 'bypass'); // No release revision configured.
  assert.equal(result.answer, 'Fictional reply.');
  assert.ok(result.receipt);
  assert.equal(result.sources, undefined);
  assert.deepEqual(metrics, ['bypass', 'model_call']);
});

test('the daily review requests both styles using only a public Python replay', async (t) => {
  const topic = 'inspect-1';
  const styles = [];
  const saved = [];
  const store = {
    pruneExpired() {},
    beginReview: () => saved.length ? null : { id: 'lease', topics: [{ topic, style: 'standard' }] },
    completeReview(day, lease, results) { saved.push(...results); return true; },
  };
  const env = {
    QUALITY: { getByName: () => store }, ENABLE_JEV_REVIEW: true, TYPESAFE_API_KEY: 'fixture',
    PYTHON_AGENT: { async fetch(url, init) {
      const request = JSON.parse(init.body);
      assert.equal(request.question, reviewQuestions.get(topic));
      assert.deepEqual(request.history, []);
      assert.equal(request.include_evidence, true);
      styles.push(request.style);
      return new Response(JSON.stringify({
        type: 'done', topic, sources: [{ sourceId: 'ref-1', text: 'Fictional passage.' }],
        reply: { mode: 'assistant', answer: 'Fictional reply.', citations: [
          { sourceId: 'ref-1', quote: 'Fictional passage.' },
        ] },
      }));
    } },
  };
  const judge = t.mock.method(globalThis, 'fetch', async (_, options) => {
    const { state } = JSON.parse(options.body);
    assert.deepEqual(JSON.parse(state).evidence, ['Fictional passage.']);
    return Response.json({ answers: { grounded: { noul: 1 }, useful: { noul: 1 } } });
  });
  assert.equal(await runDailyMaintenance(env, '2026-01-01'), 'complete');
  assert.equal(await runDailyMaintenance(env, '2026-01-01'), 'already-reviewed');
  assert.deepEqual(styles, ['standard', 'source-first']);
  assert.equal(saved[0].decision, 'keep');
  assert.equal(judge.mock.callCount(), 2);
});
