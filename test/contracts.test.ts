import assert from 'node:assert/strict';
import test from 'node:test';
import { limits, votes, type ChatTurn } from '../pages/client/contracts.ts';
import { chatPayload, earlierTurns } from '../pages/client/history.ts';
import { parseChat, parseFeedback, previousTurn, readBody } from '../src/request.ts';

const id = crypto.randomUUID();
const invalid = (error: unknown) => error instanceof Response && error.status === 400;

test('the Worker validates public turns before mapping citation IDs for the private API', () => {
  const turn: ChatTurn = {
    id, question: 'q'.repeat(limits.previousQuestion),
    answer: '🏠'.repeat(limits.previousAnswer / 2),
    sourceIds: Array(limits.citations).fill('ref-1'),
  };
  const question = '🏠'.repeat(limits.question / 2);
  const history = Array(limits.history).fill(turn);
  const chat = parseChat({ question, history });
  assert.equal(chat.history.length, limits.history);
  assert.equal(parseChat({ question: '\ufeff\u0085 Ki Te Kāinga \u0085' }).question, 'Ki Te Kāinga');
  assert.deepEqual(previousTurn(chat.history[0]), {
    id, question: turn.question, answer: turn.answer,
    citations: turn.sourceIds.map(sourceId => ({ sourceId })),
  });
  for (const changes of [
    { id: [id] }, { question: turn.question + 'a' }, { answer: turn.answer + 'a' },
    { sourceIds: [...turn.sourceIds, 'ref-1'] }, { sourceIds: ['a'.repeat(limits.sourceId + 1)] },
    { sourceIds: ['ref 1'] }, { sourceIds: [null] }, { citations: [] },
  ]) assert.throws(() => parseChat({ question, history: [{ ...turn, ...changes }] }), invalid);
  for (const changes of [
    { question: question + 'a' }, { question: '    ' }, { question: '\ufeff' }, { question: '\u0085' }, { question: '\ud800' },
    { history: [...history, turn] }, { style: 'source-first' }, { cache: true },
  ]) assert.throws(() => parseChat({ question, ...changes }), invalid);
});

test('only numeric votes and the receipt are accepted', () => {
  for (const vote of votes) assert.equal(parseFeedback({ receipt: id, vote }).vote, vote);
  for (const vote of ['1', true, false, 2, null])
    assert.throws(() => parseFeedback({ receipt: id, vote }), invalid);
  assert.throws(() => parseFeedback({ receipt: id, vote: 1, question: 'private' }), invalid);
});

test('the browser clips complete characters and discards older turns first at the byte cap', () => {
  const clipped = earlierTurns([{
    id, question: 'a'.repeat(limits.previousQuestion - 1) + '🏠',
    answer: 'a'.repeat(limits.previousAnswer - 1) + '🏠', citations: [],
  }], 'What next?')[0];
  assert.equal(clipped.question.length, limits.previousQuestion - 1);
  assert.equal(clipped.answer.length, limits.previousAnswer - 1);
  const messages = Array.from({ length: 12 }, () => ({
    id: crypto.randomUUID(), question: 'settlement ' + '家'.repeat(limits.previousQuestion),
    answer: '家'.repeat(limits.previousAnswer), citations: [],
  }));
  const payload = chatPayload(messages, 'settlement', 'bypass');
  assert.equal(payload.cache, 'bypass');
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) <= limits.bodyBytes);
  const chat = parseChat({ ...payload });
  assert.ok(chat.history.length > 0 && chat.history.length < limits.history);
  assert.equal(chat.history.at(-1)?.id, messages.at(-1)?.id);
});

test('the body cap counts bytes even without a Content-Length header', async () => {
  const request = (body: string) => new Request('https://example.test/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body,
  });
  const full = '{"question":"家"}'.padEnd(limits.bodyBytes - 2);
  assert.equal(Buffer.byteLength(full), limits.bodyBytes);
  assert.equal((await readBody(request(full))).question, '家');
  await assert.rejects(readBody(request(full + ' ')),
    (error: unknown) => error instanceof Response && error.status === 413);
});
