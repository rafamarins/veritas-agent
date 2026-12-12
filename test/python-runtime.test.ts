import type { AgentInit } from './worker-fixture.ts';
import type { PublicReply } from '../src/types.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { runDailyMaintenance } from './worker-fixture.ts';
import { handleRequest } from './worker-fixture.ts';

test('a bound Python agent receives policies only after admission and keeps evidence off the public reply', async () => {
  let admitted = false;
  const topic = 'inspect-1';
  const metrics: string[] = [];
  const store = {
    reserve: async (_: string | null, needsPolicies: boolean) => {
      assert.equal(needsPolicies, true);
      admitted = true;
      return { allowed: true, policies: { [topic]: 'source-first' } };
    },
    record: async (id: string, mode: string) => {
      assert.deepEqual([id, mode], [topic, 'assistant']);
      return crypto.randomUUID();
    },
    countCacheEvent: async (_: string, event: string) => metrics.push(event),
  };
  const env = {
    QUALITY: { getByName: () => store }, REQUEST_LIMIT: { limit: () => ({ success: true }) },
    PYTHON_AGENT: { async fetch(url: string, init: AgentInit) {
      assert.equal(admitted, true);
      assert.equal(url, 'http://localhost/answer');
      const input = JSON.parse(init.body);
      assert.deepEqual(input.policies, { [topic]: 'source-first' });
      assert.deepEqual(input.history, []);
      assert.equal(input.include_evidence, undefined);
      const reply = { mode: 'assistant', answer: 'Fictional reply.', citations: [] };
      return new Response([
        { type: 'model_call' }, { type: 'done', topic, reply, sources: ['private'] },
      ].map((value) => JSON.stringify(value)).join('\n'));
    } },
  };
  const response = await handleRequest(new Request('https://example.test/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'What happens on settlement day if the bank is late?' }),
  }), env, { waitUntil() {} });
  const result = await response.json<PublicReply>();
  assert.equal(response.status, 200);
  assert.equal(result.cacheStatus, 'bypass');
  assert.equal(result.answer, 'Fictional reply.');
  assert.ok(result.receipt);
  assert.equal('sources' in result, false);
  assert.deepEqual(metrics, ['bypass', 'model_call']);
});

function reviewResult(topic: string) {
  const answer = {
    mode: 'assistant', judgeModel: 'jev-1.14.0', answer: 'Check the plans.', sourceIds: ['ref-9'],
    scores: { grounded: 0.9, useful: 0.8 },
  };
  return {
    topic, decision: 'keep',
    current: { ...answer, style: 'standard' },
    alternate: { ...answer, style: 'source-first' },
  };
}

test('the daily job sends only a public topic and style, and commits a completed day once', async () => {
  const topic = 'inspect-1';
  const calls: unknown[] = [];
  const saved: unknown[][] = [];
  const store = {
    pruneExpired() {},
    beginReview: () => saved.length ? null : { id: 'lease', topics: [{ topic, style: 'standard' }] },
    completeReview(...args: unknown[]) { saved.push(args); return true; },
  };
  const env = {
    QUALITY: { getByName: () => store }, ENABLE_JEV_REVIEW: true,
    PYTHON_AGENT: { async fetch(url: string, init: AgentInit) {
      calls.push({ url, body: JSON.parse(init.body) });
      assert.equal(init.headers['x-veritas-worker'], '1');
      assert.equal(init.redirect, 'manual');
      return Response.json(reviewResult(topic));
    } },
  };
  assert.equal(await runDailyMaintenance(env, '2026-01-01'), 'complete');
  assert.equal(await runDailyMaintenance(env, '2026-01-01'), 'already-reviewed');
  assert.deepEqual(calls, [{ url: 'http://localhost/review', body: { topic, style: 'standard' } }]);
  assert.deepEqual(saved, [['2026-01-01', 'lease', [reviewResult(topic)], 'complete']]);
});

test('a mismatched second topic cannot apply a partial batch of style changes', async () => {
  const topics = ['inspect-1', 'budget-2'].map((topic) => ({ topic, style: 'standard' }));
  const commits: unknown[][] = [];
  const store = {
    pruneExpired() {},
    beginReview: () => ({ id: 'lease', topics }),
    completeReview(...args: unknown[]) { commits.push(args); },
  };
  const env = {
    QUALITY: { getByName: () => store }, ENABLE_JEV_REVIEW: true,
    PYTHON_AGENT: { fetch: () => Response.json({ ...reviewResult('inspect-1'), decision: 'promote' }) },
  };
  await assert.rejects(runDailyMaintenance(env, '2026-01-01'), /could not finish/);
  assert.deepEqual(commits, [['2026-01-01', 'lease', [], 'needs-review']]);
});

test('incomplete or unscored promotions leave the current policy intact', async () => {
  const topic = 'inspect-1';
  const result = reviewResult(topic);
  for (const alternate of [
    { style: 'source-first' },
    { ...result.alternate, scores: null },
    { ...result.alternate, scores: { grounded: 1.1, useful: 0.8 } },
    { ...result.alternate, answer: '' },
  ]) {
    const commits: unknown[][] = [];
    const store = {
      pruneExpired() {},
      beginReview: () => ({ id: 'lease', topics: [{ topic, style: 'standard' }] }),
      completeReview(...args: unknown[]) { commits.push(args); },
    };
    const env = {
      QUALITY: { getByName: () => store }, ENABLE_JEV_REVIEW: true,
      PYTHON_AGENT: { fetch: () => Response.json({ ...result, alternate, decision: 'promote' }) },
    };
    await assert.rejects(runDailyMaintenance(env, '2026-01-01'), /could not finish/);
    assert.deepEqual(commits, [['2026-01-01', 'lease', [], 'needs-review']]);
  }
});
