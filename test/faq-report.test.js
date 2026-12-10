import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { faqReportSql } from '../scripts/faq-report.mjs';
import { quickTopics } from '../src/chat-availability.js';
import guides from '../src/guide/answers.json' with { type: 'json' };

const candidates = guides
  .filter((guide) => !quickTopics.some(({ id }) => guide.id === id))
  .sort((a, b) => a.id.localeCompare(b.id));

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE replies (id TEXT PRIMARY KEY, day TEXT, topic TEXT, mode TEXT, vote INTEGER)');
  const insert = db.prepare("INSERT INTO replies VALUES (?, date('now', ?), ?, ?, ?)");
  function reply(topic, daysAgo, mode = 'assistant', vote = 0) {
    const id = randomUUID();
    insert.run(id, String(-daysAgo) + ' days', topic, mode, vote);
    return id;
  }
  return { db, reply };
}

test('recurrence ranks ahead of volume, with counts and sources for unpublished guide topics', (t) => {
  const { db, reply } = fixture(t);
  const [tieA, tieB, busy, recurring, spike] = candidates;
  for (const topic of [tieB.id, tieA.id, busy.id, recurring.id, ...quickTopics.map((q) => q.id), null, 'retired-topic']) {
    for (const daysAgo of [0, 1, 2]) reply(topic, daysAgo);
  }
  reply(recurring.id, 3, 'cached', -1);
  reply(busy.id, 0, 'assistant', -1);
  reply(busy.id, 0, 'cached', 1);
  for (let i = 0; i < 12; i++) reply(spike.id, 0);

  db.exec('PRAGMA query_only = ON');
  const report = db.prepare(faqReportSql());
  const rows = report.all();
  assert.deepEqual(rows.map((r) => [r.topic, r.requests, r.active_days, r.cache_hits, r.downvotes]), [
    [recurring.id, 4, 4, 1, 1],
    [busy.id, 5, 3, 1, 1],
    [tieA.id, 3, 3, 0, 0],
    [tieB.id, 3, 3, 0, 0],
  ]);
  for (const row of rows) {
    const guide = guides.find(({ id }) => id === row.topic);
    assert.equal(row.question, guide.question);
    assert.equal(row.source_url, guide.url);
  }
  assert.deepEqual(report.all(), rows);
});

test('only the latest 30 UTC dates count and smoke receipts are removed before measuring recurrence', (t) => {
  const { db, reply } = fixture(t);
  const [guide] = candidates;
  reply(guide.id, 30, 'cached', -1);
  reply(guide.id, 29);
  reply(guide.id, 1);
  const smoke = reply(guide.id, 0, 'cached', -1);
  reply(guide.id, -1, 'cached', -1);

  db.exec('PRAGMA query_only = ON');
  const rows = db.prepare(faqReportSql()).all();
  assert.deepEqual(rows.map((r) => [r.topic, r.requests, r.active_days, r.cache_hits, r.downvotes]),
    [[guide.id, 3, 3, 1, 1]]);
  assert.deepEqual(db.prepare(faqReportSql([smoke])).all(), []);
});

test('the CLI excludes stored and operator-supplied test receipts and fails on malformed records', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'veritas-faq-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Run against a disposable results directory so local verification files cannot affect the test.
  mkdirSync(join(dir, 'scripts'));
  mkdirSync(join(dir, 'test-results'));
  symlinkSync(fileURLToPath(new URL('../src/', import.meta.url)), join(dir, 'src'), 'junction');
  const script = join(dir, 'scripts/faq-report.mjs');
  copyFileSync(new URL('../scripts/faq-report.mjs', import.meta.url), script);

  const { db, reply } = fixture(t);
  const { id } = candidates[0];
  for (const day of [0, 1, 2]) reply(id, day);
  const automatic = reply(id, 0, 'cached', -1);
  const manual = reply(id, 1, 'cached', -1);
  writeFileSync(join(dir, 'test-results/probe-live-verification.json'), JSON.stringify([{ receipt: automatic }]));
  const extra = join(dir, 'more-receipts.json');
  writeFileSync(extra, JSON.stringify([manual]));

  const run = () => spawnSync(process.execPath, [script, extra], { encoding: 'utf8' });
  const valid = run();
  assert.equal(valid.status, 0, valid.stderr);
  db.exec('PRAGMA query_only = ON');
  const rows = db.prepare(valid.stdout).all();
  assert.deepEqual(rows.map((r) => [r.topic, r.requests, r.cache_hits, r.downvotes]), [[id, 3, 0, 0]]);

  writeFileSync(extra, JSON.stringify([{ receipt: 'missing-receipt' }]));
  const invalid = run();
  assert.notEqual(invalid.status, 0);
  assert.equal(invalid.stdout, '');
  assert.match(invalid.stderr, /receipt/i);
});
