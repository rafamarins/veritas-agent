import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestHarness } from 'wrangler';
import references from '../sources/references.json' with { type: 'json' };
import snapshot from '../src/guide/reference-index.json' with { type: 'json' };

const harness = createTestHarness({ workers: [{ configPath: './worker/wrangler.local.jsonc' }] });
let store, sql;
before(async () => {
  await harness.listen();
  const worker = harness.getWorker('veritas-agent');
  const { QUALITY } = await worker.getEnv();
  const name = 'answer-cache-test';
  store = QUALITY.getByName(name);
  sql = await worker.getDurableObjectStorage('QUALITY', { name });
});
after(() => harness.close());

test('only public verified evidence survives a cache write and revision change', async () => {
  const ref = references.find((r) => r.id === 'ref-2');
  const record = snapshot.records.find((r) => r.id === ref.id);
  const passage = record.passages.find((p) => p.text.includes(ref.excerpt));
  const citation = {
    sourceId: ref.id, kind: 'reference', title: ref.title, publisher: ref.publisher,
    url: ref.url, section: passage.heading, checkedOn: passage.checkedOn ?? record.checkedOn,
    quote: ref.excerpt, shortened: false,
  };
  const reply = { mode: 'assistant', answer: 'Contact the scheme provider.', citations: [citation] };
  const key = 'deposit-2/en/standard';

  assert.equal(await store.readCachedAnswer(key, 'revision-a'), null);
  const startedAt = Date.now();
  assert.equal(await store.writeCachedAnswer(key, 'revision-a', {
    ...reply, receipt: 'private', cacheStatus: 'miss', citations: [{ ...citation, note: 'private' }],
  }), true);
  const [row] = await sql.exec('SELECT reply, expires_at FROM answer_cache WHERE key=?', key);
  assert.deepEqual(JSON.parse(row.reply), reply);
  assert.ok(row.expires_at >= startedAt + 86400000 && row.expires_at <= Date.now() + 86400000);
  const cached = await store.readCachedAnswer(key, 'revision-a');
  assert.equal(cached.answer, reply.answer);
  assert.equal(await store.readCachedAnswer(key, 'revision-b'), null);

  for (const invalid of [
    { ...reply, mode: 'sources' },
    { ...reply, citations: [citation, { ...citation, kind: 'memory' }] },
    { ...reply, citations: [{ ...citation, additionalQuotes: [{ quote: 'invented passage' }] }] },
  ]) assert.equal(await store.writeCachedAnswer(key, 'revision-b', invalid), false);
  assert.equal(await store.writeCachedAnswer(key, 'revision-b', reply), true);
  assert.equal(await store.readCachedAnswer(key, 'revision-a'), null);
  assert.deepEqual(await sql.exec('SELECT revision FROM answer_cache'), [{ revision: 'revision-b' }]);

  await sql.exec('UPDATE answer_cache SET expires_at=0 WHERE key=?', key);
  assert.equal(await store.readCachedAnswer(key, 'revision-b'), null);
  await store.pruneExpired(new Date().toISOString().slice(0, 10));
  assert.deepEqual(await sql.exec('SELECT key FROM answer_cache'), []);
});

test('a cached reply only prioritises its topic for review when voted down', async () => {
  const day = new Date().toISOString().slice(0, 10);
  const topic = 'deposit-2';
  const id = await store.record(topic, 'cached');
  const neutral = await store.beginReview(day);
  assert.equal(neutral.topics.some((item) => item.topic === topic), false);
  assert.equal(await store.vote(id, -1), true);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const voted = await store.beginReview(tomorrow);
  assert.equal(voted.topics.some((item) => item.topic === topic), true);
});

test('daily cache counters accumulate concurrent events and expire with other aggregates', async () => {
  const days = ['2025-12-31', '2026-01-01', '2026-01-31'];
  await Promise.all([
    store.countCacheEvent(days[0], 'miss'),
    store.countCacheEvent(days[1], 'hit'),
    store.countCacheEvent(days[2], 'model_call'),
    ...Array.from({ length: 10 }, () => store.countCacheEvent(days[2], 'bypass')),
  ]);
  await store.pruneExpired(days[2]);
  assert.deepEqual(await sql.exec('SELECT * FROM cache_metrics ORDER BY day'), [
    { day: days[1], hits: 1, misses: 0, bypasses: 0, model_calls: 0 },
    { day: days[2], hits: 0, misses: 0, bypasses: 10, model_calls: 1 },
  ]);
});
