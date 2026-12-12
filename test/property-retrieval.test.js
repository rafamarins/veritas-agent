import assert from 'node:assert/strict';
import test from 'node:test';
import { ask } from '../src/assistant.js';
import { handleRequest } from '../src/http.js';
import { contextFor } from '../src/retrieval.js';
import references from '../sources/references.json' with { type: 'json' };

function turn(question, sourceIds = []) {
  return { question, answer: 'Ask the council.', citations: sourceIds.map((sourceId) => ({ sourceId })) };
}

async function checkEvidence(context, ids) {
  let messages;
  const AI = { async run(_, request) {
    messages = request.messages;
    return { response: { answer: 'Ask the council.', sources: ['S1'] } };
  } };
  await ask({ AI }, context);
  const [system, data] = messages;
  assert.match(system.content, /never establishes safety/);
  assert.match(system.content, /Do not assume which/);
  assert.match(system.content, /lower category may still be mapped/);
  assert.match(system.content, /a neighbour's zone/);
  const { sources } = JSON.parse(data.content);
  for (const id of ids) {
    const { excerpt } = references.find((ref) => ref.id === id);
    const selected = sources.find((s) => s.kind === 'reference' && s.text === excerpt);
    assert.ok(selected?.quote && excerpt.includes(selected.quote), id);
    assert.ok(context.sources.some((s) => s.sourceId === id && s.text === excerpt && s.checkedOn));
  }
}

test('Auckland checks and follow-ups keep checked publisher passages selectable', async () => {
  for (const [question, ids] of [
    ['No match for a flood plain, flood prone area or overland flow path. Drainage?', ['ref-49', 'ref-52']],
    ['Stormwater unknown. What about drains and consents for an extension?', ['ref-52', 'ref-10']],
    ['Moderate or higher shallow landslide susceptibility. Which slope reports?', ['ref-50']],
    ['Base zone identified at the address point. What about development next door?', ['ref-51', 'ref-53']],
    ['What if the LIM and property file are missing consent records?', ['ref-39', 'ref-9']],
  ]) {
    const original = 'My Auckland map check. ' + question;
    await checkEvidence(contextFor([], original), ids);
    await checkEvidence(contextFor([turn(original)], 'Who can check that for me?'), ids);
  }
  assert.ok(!contextFor([], 'Who can check that for me?').propertyChecks);
});

test('a national drainage citation only carries forward an Auckland drainage conversation', async () => {
  const history = (city) => [
    turn('My ' + city + ' map check couldn’t confirm a stormwater feature. Before planning an extension, what should I ask the council about drains and consents?', ['ref-52']),
    turn('Who can check that for me?', ['ref-52']),
  ];
  const question = 'What should I ask them?';
  await checkEvidence(contextFor(history('Auckland'), question), ['ref-52']);
  assert.ok(!contextFor(history('Wellington'), question).propertyChecks);
  assert.ok(!contextFor(history('Auckland'), 'What about mortgages?').propertyChecks);
});

test('private property turns bypass the shared answer cache and topic review', async () => {
  const topics = [];
  const store = {
    reserve(topic) { topics.push(topic); return { allowed: true, style: 'standard' }; },
    record(topic) { topics.push(topic); return crypto.randomUUID(); },
  };
  const env = {
    REQUEST_LIMIT: { limit: async () => ({ success: true }) },
    QUALITY: { getByName: () => store },
    AI: { run: async () => ({ response: { answer: 'Ask the council.', sources: ['S1'] } }) },
  };
  for (const question of ['My Auckland map check found a flood plain, what should I ask?', 'What is the settlement day process?']) {
    assert.ok(contextFor([], question).topic);
    const response = await handleRequest(new Request('https://veritas.example/api/chat', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, cache: 'bypass' }),
    }), env);
    const reply = await response.json();
    assert.equal(reply.mode, 'assistant');
    assert.equal(reply.cacheStatus, 'bypass');
  }
  assert.deepEqual(topics, [null, null, null, null]);
});
