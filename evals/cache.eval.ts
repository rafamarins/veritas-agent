// Run from the repository root. Every run starts with a new local Worker and database.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { turnId } from '../pages/client/contracts.ts';
import { isRecord } from '../pages/client/model.ts';
import guides from '../src/guide/answers.json' with { type: 'json' };
import cases from './cache-cases.json' with { type: 'json' };
import { openCacheRuntime } from './cache-runtime.ts';

const { values: { ollama } } = parseArgs({ options: { ollama: { type: 'string' } } });
type Runtime = Awaited<ReturnType<typeof openCacheRuntime>>;
type Reply = Awaited<ReturnType<Runtime['send']>>;
type Guide = typeof guides[number];

function guideFor(topic: string): Guide {
  const guide = guides.find((entry) => entry.id === topic);
  assert.ok(guide, 'Missing guide for ' + topic);
  return guide;
}

let runtime: Runtime;
const receipts = new Set<string>();
beforeEach(async () => { runtime = await openCacheRuntime({ ollamaModel: ollama }); });
afterEach(async () => { await runtime?.close(); });

async function check(
  question: string,
  status: 'hit' | 'miss' | 'bypass',
  expectedCalls: string[],
  options: Parameters<Runtime['send']>[1] = {},
) {
  const start = runtime.modelCalls.length;
  const reply = await runtime.send(question, options);
  assert.equal(reply.cacheStatus, status, question);
  assert.deepEqual(runtime.modelCalls.slice(start), expectedCalls, 'model calls for: ' + question);
  assert.match(reply.receipt, turnId);
  assert.ok(!receipts.has(reply.receipt), 'receipt reused for: ' + question);
  receipts.add(reply.receipt);
  return reply;
}

// Check the exact citations returned by the Worker with the buyer suite's Python verifier.
function assertVerified(citations: Reply['citations']) {
  const result = execFileSync('uv', ['run', '--directory', 'python', '--locked', 'python', '-m', 'evals.evidence'], {
    input: JSON.stringify(citations),
    encoding: 'utf8',
  });
  const verdict: unknown = JSON.parse(result);
  assert.ok(isRecord(verdict));
  assert.deepEqual(verdict.invalidCitations, []);
}

function assertAdmitted(reply: Reply, guide: Guide) {
  assert.equal(reply.mode, 'assistant');
  assert.ok(reply.answer.trim());
  assert.ok(reply.citations.some((c) => c.url === guide.url), 'missing intended source for ' + guide.id);
  assert.ok(reply.citations.every((c) => c.kind === 'reference'));
  assertVerified(reply.citations);
}

function assertReplay(hit: Reply, first: Reply) {
  assert.equal(hit.mode, first.mode);
  assert.equal(hit.answer, first.answer);
  assert.deepEqual(hit.citations, first.citations);
}

const settlement = guideFor('settlement-1');
for (const row of cases.filter((row) => !ollama || row.topic === settlement.id)) {
  test(row.topic + ' reuses equivalent questions and bypasses changed meaning', async () => {
    const guide = guideFor(row.topic);
    const first = await check(row.first, 'miss', [guide.question]);
    assertAdmitted(first, guide);
    assertReplay(await check(row.equivalent, 'hit', [], { stream: true }), first);
    for (const question of row.different) {
      await check(question, 'bypass', [question]);
    }
    assertReplay(await check(guide.question, 'hit', []), first);
  });
}

if (!ollama) {
  test('production counters match cache decisions and observed model requests', async () => {
    const row = cases.find((entry) => entry.topic === settlement.id);
    assert.ok(row);
    const q = settlement.question;
    const first = await check(row.first, 'miss', [q]);
    assertReplay(await check(row.equivalent, 'hit', [], { stream: true }), first);
    const detail = row.different[0];
    await check(detail, 'bypass', [detail]);
    const scope = await check('Please contact my lawyer to arrange settlement.', 'bypass', []);
    assert.equal(scope.mode, 'scope');

    await runtime.expire();
    runtime.failNextInference();
    const fallback = await check(q, 'miss', [q], { stream: true });
    assert.equal(fallback.mode, 'sources');

    // Run the same paraphrase with reuse disabled to measure the avoided call.
    const before = runtime.modelCalls.length;
    await check(row.equivalent, 'bypass', [row.equivalent], { cache: 'bypass' });
    const callsSaved = runtime.modelCalls.length - before;
    const expected = { hits: callsSaved, misses: 2, bypasses: 3, model_calls: runtime.modelCalls.length };

    // The Worker can finish the response before its metric writes complete.
    const deadline = Date.now() + 3000;
    let totals = await runtime.cacheMetrics();
    while (!isDeepStrictEqual(totals, expected) && Date.now() < deadline) {
      await delay(25);
      totals = await runtime.cacheMetrics();
    }
    assert.deepEqual(totals, expected);
  });

  test('translated guide questions have independent entries', async () => {
    const english = await check(settlement.question, 'miss', [settlement.question]);
    for (const { question } of Object.values(settlement.translations)) {
      const first = await check(question, 'miss', [question], { stream: true });
      assertAdmitted(first, settlement);
      assertReplay(await check(question, 'hit', []), first);
    }
    assertReplay(await check(settlement.question, 'hit', []), english);
  });

  test('history, explicit bypass and an action request leave the existing answer intact', async () => {
    const q = settlement.question;
    const original = await check(q, 'miss', [q]);
    const history = [{ id: crypto.randomUUID(), question: 'My fictional lender delayed settlement.',
      answer: 'Ask your lawyer what remains outstanding.', sourceIds: [] }];
    await check(q, 'bypass', [q], { history });
    await check(q, 'bypass', [q], { cache: 'bypass' });
    const scope = await check('Please contact my lawyer to arrange settlement.', 'bypass', []);
    assert.equal(scope.mode, 'scope');
    assertReplay(await check(q, 'hit', []), original);
  });

  test('a style change uses its own answer and switching back reuses the original', async () => {
    const q = settlement.question;
    const original = await check(q, 'miss', [q]);
    await runtime.setStyle(settlement.id, 'source-first');
    const alternate = await check(q, 'miss', [q]);
    assertAdmitted(alternate, settlement);
    assert.notEqual(alternate.answer, original.answer);
    assertReplay(await check(q, 'hit', []), alternate);
    await runtime.setStyle(settlement.id, 'standard');
    assertReplay(await check(q, 'hit', []), original);
  });

  test('settlement day and pre-settlement inspections warm separate answers', async () => {
    const rows = cases.filter((row) => row.topic.startsWith('settlement-'));
    const originals: Reply[] = [];
    for (const row of rows) {
      const guide = guideFor(row.topic);
      const reply = await check(row.first, 'miss', [guide.question]);
      assertAdmitted(reply, guide);
      originals.push(reply);
    }
    for (const [i, row] of rows.entries()) {
      assertReplay(await check(row.equivalent, 'hit', []), originals[i]);
    }
  });

  test('a valid quotation from the wrong source cannot warm the cache', async () => {
    const q = settlement.question;
    runtime.citeOtherReferenceOnce();
    const wrong = await check(q, 'miss', [q]);
    assert.equal(wrong.mode, 'assistant');
    assert.ok(wrong.citations.length > 0);
    assertVerified(wrong.citations);
    assert.ok(wrong.citations.every((citation) => citation.url !== settlement.url));
    const recovered = await check(q, 'miss', [q]);
    assertAdmitted(recovered, settlement);
    assertReplay(await check(q, 'hit', []), recovered);
  });

  test('expiration forces fresh inference and an outage cannot populate the cache', async () => {
    const q = settlement.question;
    const stale = await check(q, 'miss', [q]);
    await runtime.expire();
    runtime.failNextInference();
    const fallback = await check(q, 'miss', [q]);
    assert.equal(fallback.mode, 'sources');
    const recovered = await check(q, 'miss', [q]);
    assertAdmitted(recovered, settlement);
    assert.notEqual(recovered.answer, stale.answer);
    assertReplay(await check(q, 'hit', []), recovered);
  });
}
