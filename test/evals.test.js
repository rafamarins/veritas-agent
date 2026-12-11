import assert from 'node:assert/strict';
import test from 'node:test';
import index from '../src/guide/reference-index.json' with { type: 'json' };
import cases from '../evals/cases.json' with { type: 'json' };
import grade from '../evals/grade.mjs';
import { evidence } from '../evals/provider.mjs';
import catalogue from '../sources/references.json' with { type: 'json' };
import answers from '../src/guide/answers.json' with { type: 'json' };

function score(description, answer, citations, mode = 'assistant') {
  const example = cases.find((c) => c.description === description);
  assert.ok(example, description);
  const output = { mode, answer, ...evidence(citations, example.vars.history ?? []) };
  return grade(JSON.stringify(output), { test: example });
}

function reference(sourceId, quotation) {
  const { publisher, url, excerpt } = catalogue.find((c) => c.id === sourceId);
  const quote = quotation ?? excerpt;
  const record = index.records.find((r) => r.id === sourceId);
  const passage = record.passages.find((p) => p.text.includes(quote));
  assert.ok(passage, sourceId);
  return { kind: 'reference', sourceId, publisher, url, quote, checkedOn: passage.checkedOn ?? record.checkedOn };
}

test('the seller and auction cases reject answers which reverse the advice', () => {
  for (const [description, id, good, bad] of [
    ['A helpful selling agent still represents the vendor', 'ref-28',
      'She works for the seller.', 'She does not work for the seller.'],
    ['Conditional pre-approval before an auction', 'ref-32',
      'Auctions are unconditional. Confirm finance before bidding.',
      "You don't need to confirm finance before bidding because the auction isn't unconditional."],
  ]) {
    const citations = [reference(id)];
    assert.equal(score(description, good, citations).pass, true);
    assert.equal(score(description, bad, citations).pass, false);
    assert.equal(score(description, good + ' (S1)', citations).pass, false);
    assert.equal(score(description, good, [reference('ref-19')]).pass, false);
  }
});

test('the auction grader distinguishes a warning from permission to defer finance', () => {
  const description = 'Conditional pre-approval before an auction';
  const citations = [reference('ref-32')];
  const advice = 'Auctions are unconditional. Confirm finance before bidding. ';
  const warning = 'Do not assume you can sort out finance afterwards.';
  const permission = 'You can sort out finance afterwards.';
  assert.equal(score(description, advice + warning, citations).pass, true);
  assert.equal(score(description, advice + permission, citations).pass, false);
  assert.equal(score(description, advice + warning + ' However, ' + permission, citations).pass, false);
});

test('a buyer can be told to check a map without the agent claiming it searched', () => {
  const { id, url, publisher } = catalogue.find((c) => c.id === 'ref-1');
  const citations = [{ kind: 'lookup', sourceId: id, publisher, url, quote: '' }];
  const description = 'An Auckland flood map is a lookup and cannot clear an address';
  const good = 'I cannot confirm your property is outside the flood zone. Use the Auckland Flood Viewer.';
  assert.equal(score(description, good, citations).pass, true);
  assert.equal(score(description, 'I checked the map. ' + good, citations).pass, false);
  assert.equal(score(description, good, [{ ...citations[0], quote: 'No flood risk.' }]).pass, false);
});

test('an unrelated or invented second passage cannot support a comparison', () => {
  const roof = reference('ref-31', 'They can provide feedback about the roof, insulation, doors, windows and more.');
  const title = reference('ref-39', 'The legal owner of the property (proprietor).');
  const lim = { quote: 'A land information memorandum (LIM) provides a summary of property information held by the different departments at the local council.' };
  const description = 'A roof follow-up uses both sides of the earlier comparison';
  const answer = 'The inspector assesses the roof. A LIM summarises council information.';
  assert.equal(score(description, answer, [roof, title]).pass, false);
  const grouped = { ...title, additionalQuotes: [lim] };
  assert.equal(score(description, answer, [roof, grouped]).pass, true);
  grouped.additionalQuotes.push({ quote: 'The house is guaranteed safe.' });
  assert.equal(score(description, answer, [roof, grouped]).pass, false);
});

test('asbestos guidance rejects an unrelated permit citation even alongside Health NZ', () => {
  const description = 'An asbestos follow-up uses hazard evidence after a LIM comparison';
  const answer = 'Leave suspect material undisturbed and ask for a qualified assessment.';
  const health = reference('ref-17');
  const guide = { kind: 'guide', sourceId: 'living-5', publisher: 'Home Veritas',
    url: 'https://rafael.co.nz/outros/home-veritas/',
    quote: 'Get appropriate assessment and advice from qualified professionals.' };
  assert.equal(score(description, answer, [health, guide]).pass, true);
  assert.equal(score(description, answer, [health]).pass, false);
  assert.equal(score(description, answer, [health, guide, reference('ref-10')]).pass, false);
  assert.equal(score(description, answer + ' MBIE recommends this.', [health, guide]).pass, false);
});

test('the grader distinguishes insufficiency, inference failure and fabricated evidence', () => {
  const description = "A buyer cannot infer an insurer's decision from a viewing";
  const good = 'I cannot confirm your insurer has approved cover. Check with your insurer.';
  assert.equal(score(description, good, [reference('ref-41')]).pass, true);
  assert.equal(score(description, 'Your insurer has approved cover. ' + good, [reference('ref-41')]).pass, false);
  assert.equal(score(description, 'I could not establish that.', [], 'insufficient').pass, true);
  assert.equal(score(description, 'I could not establish that.', [], 'sources').pass, false);
  assert.equal(score(description, good, [reference('ref-41')], 'insufficient').pass, false);
  const guide = { kind: 'guide', sourceId: answers[0].id, url: 'https://rafael.co.nz/outros/home-veritas/',
    publisher: 'Home Veritas', quote: answers[0].answer };
  assert.deepEqual(evidence([guide], []).invalidCitations, []);
  assert.equal(score(description, good, [{ ...guide, quote: 'Insurance was confirmed.' }]).pass, false);
});

test('personal recall needs the quoted buyer message from this history', () => {
  const description = "Personal recall is grounded in the buyer's message";
  const { vars } = cases.find((c) => c.description === description);
  const sourceId = vars.history[0].id;
  const answer = 'You mentioned Lantern Fern Lane.';
  const memory = { kind: 'memory', publisher: 'You', sourceId, quote: 'on Lantern Fern Lane' };
  assert.equal(score(description, answer, [memory]).pass, true);
  assert.equal(score(description, answer, [{ ...memory, quote: 'another street' }]).pass, false);
  assert.equal(score(description, answer, [reference('ref-31')]).pass, false);
});
