import assert from 'node:assert/strict';
import test from 'node:test';
import { contextFor } from '../src/retrieval.js';
import references from '../sources/references.json' with { type: 'json' };

const auction = references.find((ref) => ref.id === 'ref-32');
const finance = references.find((ref) => ref.id === 'ref-36');

test('auction finance questions retrieve the reviewed timing rule as selectable evidence', () => {
  for (const question of [
    'Is pre-approval enough at an auction?',
    'Can the lender confirm our loan after the auction?',
    'When do buyers get finance for auctions?',
  ]) {
    const context = contextFor([], question);
    for (const ref of [auction, finance]) {
      assert.ok(context.linkedUrls.includes(ref.url));
      const passages = context.sources.filter((s) => s.url === ref.url);
      assert.equal(passages.filter((s) => s.text === ref.excerpt).length, 1);
      assert.equal(passages[0].quote, ref.excerpt);
      assert.ok(passages.length <= 2);
    }
  }
});

test('a question about pre-approval alone keeps its finance focus', () => {
  const context = contextFor([], 'What does pre-approval actually approve?');
  assert.ok(context.linkedUrls.includes(finance.url));
  assert.notEqual(context.sources.find((s) => s.kind === 'reference').url, auction.url);
});
