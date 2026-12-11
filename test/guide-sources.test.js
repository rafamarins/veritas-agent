import assert from 'node:assert/strict';
import test from 'node:test';
import refs from '../sources/references.json' with { type: 'json' };
import answers from '../src/guide/answers.json' with { type: 'json' };
import cards from '../src/guide/cards.json' with { type: 'json' };
import index from '../src/guide/reference-index.json' with { type: 'json' };

test('every source linked from either guide collection has a registry entry', () => {
  const urls = new Set(refs.map((r) => r.url));
  for (const a of answers) {
    assert.ok(urls.has(a.url), a.url);
    for (const lang of ['pt-BR', 'es', 'zh-Hans'])
      assert.ok(a.translations[lang].question);
  }
  for (const card of cards)
    for (const url of card.links) assert.ok(urls.has(url), url);
  for (const ref of refs) {
    assert.match(ref.url, /^https:\/\//);
    if (ref.kind === 'lookup') {
      assert.ok(!ref.excerpt);
      continue;
    }
    const page = index.records.find((r) => r.id === ref.id);
    assert.match(page.checkedOn, /^\d{4}-\d\d-\d\d$/);
    assert.ok(
      page.passages.some((p) => p.text.includes(ref.excerpt)),
      ref.title,
    );
  }
});
