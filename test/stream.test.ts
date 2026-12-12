import assert from 'node:assert/strict';
import test from 'node:test';
import { readChat } from '../pages/client/stream.ts';
import { handleRequest } from './worker-fixture.ts';

const encoder = new TextEncoder();
const encode = (event: unknown) => encoder.encode(JSON.stringify(event) + '\n');
const citation = { kind: 'reference', sourceId: 'ref-1', quote: 'A fictional excerpt.', url: 'https://example.nz/record' };

function chat(stream: BodyInit, record: (topic: string, mode: string) => Promise<string> | string) {
  const request = new Request('https://veritas.test/api/chat', {
    method: 'POST',
    headers: { accept: 'application/x-ndjson', 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'What council documents should I ask for at a viewing?' }),
  });
  return handleRequest(request, {
    REQUEST_LIMIT: { limit: async () => ({ success: true }) },
    QUALITY: { getByName: () => ({ reserve: async () => ({ allowed: true }), record }) },
    PYTHON_AGENT: {
      async fetch(_, init) {
        assert.equal(JSON.parse(init.body).stream, true);
        return new Response(stream);
      },
    },
  });
}

test('validated Python deltas reach the browser before completion; only a complete reply gets a receipt', async () => {
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(controller) { upstream = controller; } });
  const records: string[][] = [];
  const response = await chat(stream, async (...args) => { records.push(args); return 'receipt'; });
  assert.match(response.headers.get('content-type') ?? '', /application\/x-ndjson/);
  const first = Promise.withResolvers<string>();
  const parts: string[] = [];
  const pending = readChat(response.body, (text) => { parts.push(text); first.resolve(text); });
  const bytes = encode({ type: 'delta', text: 'Māori ' });
  const split = bytes.indexOf(0xc4) + 1;
  upstream.enqueue(bytes.slice(0, split));
  upstream.enqueue(bytes.slice(split));
  assert.equal(await first.promise, 'Māori ');
  assert.equal(records.length, 0);
  upstream.enqueue(encode({ type: 'delta', text: 'land.' }));
  upstream.enqueue(encode({ type: 'done', topic: 'inspect-1',
    reply: { mode: 'assistant', answer: 'Māori land.', citations: [citation] } }));
  upstream.close();
  const reply = await pending;
  assert.equal(reply.answer, parts.join(''));
  assert.deepEqual(reply.citations, [citation]);
  assert.equal(reply.receipt, 'receipt');
  assert.deepEqual(records, [['inspect-1', 'assistant']]);
});

test('a missing or malformed Python completion cannot turn partial text into a saved reply', async () => {
  const partial = encode({ type: 'delta', text: 'Read the file ' });
  for (const incomplete of [partial, encode({ type: 'done', reply: { answer: 'Invalid.' } })]) {
    const response = await chat(incomplete, () => assert.fail('partial answer was recorded'));
    await assert.rejects(readChat(response.body), /Could not finish/);
  }
  await assert.rejects(readChat(new Response(partial).body), /interrupted/);
});

test('a daily provider quota marker attaches the NZ reset and preserves supporting excerpts', async () => {
  const stream = encode({ type: 'done', topic: 'inspect-1', providerQuotaExceeded: true,
    reply: { mode: 'sources', answer: 'Here are the closest passages.', citations: [citation] } });
  const reply = await readChat((await chat(stream, () => 'receipt')).body);
  assert.equal(reply.mode, 'sources');
  assert.match(reply.answer, /^Chat is unavailable until .+ \(New Zealand time\)\.$/);
  assert.ok(reply.availability && 'quickAnswers' in reply.availability);
  assert.ok(Array.isArray(reply.availability.quickAnswers));
  assert.ok(reply.availability.quickAnswers.some((entry) => entry.question && entry.answer));
  assert.deepEqual(reply.citations, [citation]);
});

test('disconnecting cancels the unfinished private response and skips the receipt', async () => {
  let upstream!: ReadableStreamDefaultController<Uint8Array>;
  const cancelled = Promise.withResolvers<void>();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { upstream = controller; },
    cancel() { cancelled.resolve(); },
  });
  let records = 0;
  const response = await chat(stream, () => { records++; return 'receipt'; });
  assert.ok(response.body);
  const reader = response.body.getReader();
  upstream.enqueue(encode({ type: 'delta', text: 'Read the ' }));
  assert.match(new TextDecoder().decode((await reader.read()).value), /Read the/);
  await reader.cancel();
  await cancelled.promise;
  assert.equal(records, 0);
});
