import assert from 'node:assert/strict';
import test from 'node:test';
import { ask, readAnswer } from '../src/assistant.js';
import { contextFor } from '../src/retrieval.js';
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

test('retrieves official LIM text and keeps each quote traceable', () => {
  const context = contextFor([], 'What does a LIM tell me?');
  assert.ok(
    context.sources.some((s) => s.kind === 'reference' && /LIM/.test(s.text)),
  );
  for (const s of context.sources) assert.ok(s.text.includes(s.quote));
  for (const s of context.sources.filter((s) => s.kind === 'guide'))
    assert.equal(new URL(s.url).hostname, 'rafael.co.nz');
});

test('an exact translated guide question retrieves its original topic', () => {
  const a = answers.find((a) => a.id === 'inspect-1');
  for (const lang of ['pt-BR', 'es', 'zh-Hans'])
    assert.ok(
      contextFor([], a.translations[lang].question).sources.some(
        (s) => s.sourceId === a.id,
      ),
      lang,
    );
});

test('a translated guide question keeps its known language beside English evidence', async () => {
  const question = answers[0].translations['pt-BR'].question;
  let messages;
  const env = {
    AI: {
      async run(_, request) {
        messages = request.messages;
        return { response: '{"answer":"Sem dados.","sources":[]}' };
      },
    },
  };
  await ask(env, contextFor([], question));
  assert.match(
    messages[0].content,
    /Write the entire answer in Brazilian Portuguese/,
  );
  assert.equal(JSON.parse(messages[1].content).question, question);
});

test('a follow-up uses the prior conversation and retrieves relevant sources again', () => {
  const first = 'What does a LIM say about council records?';
  const primary = contextFor([], first).sources.find(
    (s) => s.kind === 'reference',
  );
  const previous = [
    {
      id: 'first',
      question: first,
      answer: 'It summarises council records.',
      citations: [primary],
    },
  ];
  const follow = contextFor(previous, 'What does it leave out?');
  assert.equal(follow.previous[0].question, first);
  assert.ok(
    follow.sources.some(
      (s) => s.sourceId === primary.sourceId || /LIM/.test(s.text),
    ),
  );
});

test('the LIM pill grounds a comparison in the inspection and council records it described', () => {
  const pill = answers.find((answer) => answer.id === 'inspect-1');
  const history = [{ ...pill, citations: [{ sourceId: pill.id }] }];
  for (const question of [
    'Of the two checks you just compared, which one would help me understand the condition of the roof, and what does the other one cover?',
    'Would either of those tell me what shape the roof is in?',
    'What do the two reports cover?',
  ]) {
    const context = contextFor(history, question);
    const passages = context.sources.filter((s) => s.kind === 'reference');
    assert.deepEqual(new Set(passages.map((s) => s.sourceId)), new Set(['ref-31', 'ref-39']));
    assert.ok(passages.every((s) => context.linkedUrls.includes(s.url) && s.text.includes(s.quote)));
    assert.match(passages.find((s) => s.sourceId === 'ref-31').quote, /feedback about the roof/i);
    const records = passages.filter((s) => s.sourceId === 'ref-39');
    assert.ok(records.some((s) => /LIM.+summary.+local council/i.test(s.quote)));
    assert.ok(records.some((s) => /property file.+plans/i.test(s.text)));
    assert.ok(records.some((s) => s.section === 'Title search' && /legal owner/i.test(s.text)));
    assert.ok(records.some((s) => /interests on a title/i.test(s.text)));
    assert.ok(records.some((s) => /consents filed in the property file or the LIM/i.test(s.text)));
  }
  const next = contextFor(history, 'Which one is better, a fixed or floating mortgage?');
  assert.ok(next.sources.some((s) => s.kind === 'reference' && /mortgage|loan/i.test(s.text)));
});

test('a roof hazard follow-up keeps both the new hazard evidence and the earlier comparison', () => {
  const pill = answers.find((answer) => answer.id === 'inspect-1');
  const history = [{ ...pill, citations: [{ sourceId: pill.id }] }];
  const context = contextFor(history, 'Could that roof contain asbestos, and what should I do before disturbing it?');
  assert.equal(context.topic, 'living-5');
  const hazard = context.sources.find((source) => source.kind === 'reference');
  assert.equal(hazard.sourceId, 'ref-17');
  assert.equal(hazard.publisher, 'Health New Zealand');
  assert.ok(hazard.quote && hazard.text.includes(hazard.quote));
  const ids = new Set(context.sources.map((source) => source.sourceId));
  for (const id of ['living-5', 'inspect-1', 'ref-31', 'ref-39']) assert.ok(ids.has(id), id);
  const permitPage = refs.find((ref) => ref.id === 'ref-10');
  assert.ok(!context.linkedUrls.includes(permitPage.url));
  assert.ok(!ids.has(permitPage.id));
  const permits = contextFor(history, 'Could asbestos in that roof affect building consent requirements?');
  assert.ok(permits.linkedUrls.includes(permitPage.url));
  for (const source of context.sources.filter((s) => s.kind === 'reference')) {
    assert.ok(context.linkedUrls.includes(source.url));
  }
});

test('asbestos assessment advice and publisher guidance keep their own quotations in JSON and streamed replies', async () => {
  const pill = answers.find((a) => a.id === 'inspect-1');
  const context = contextFor([{ ...pill, citations: [{ sourceId: pill.id }] }],
    'Could that roof contain asbestos, and what should I do before disturbing it?');
  const guide = answers.find((a) => a.id === 'living-5');
  const answer = 'Leave suspect material alone and seek a qualified assessment before starting work.';
  for (const stream of [false, true]) {
    for (const chosen of ['guide', 'reference']) {
      const run = async (_, request) => {
        const { sources } = JSON.parse(request.messages[1].content);
        const source = sources.find((s) => s.kind === chosen &&
          (chosen === 'guide' ? s.publisher === 'Home Veritas' : s.publisher === 'Health New Zealand'));
        const keys = [source.key];
        if (!stream) return { response: JSON.stringify({ answer, sources: keys }) };
        const tokens = JSON.stringify(keys) + '\n' + answer;
        return new Response('data: ' + JSON.stringify({ response: tokens }) + '\n\ndata: [DONE]\n\n').body;
      };
      let visible = '';
      const options = stream ? { onText: (text) => { visible += text; } } : {};
      const reply = await ask({ AI: { run } }, context, 'standard', options);
      assert.equal(reply.mode, 'assistant');
      assert.equal(reply.answer, answer);
      if (stream) assert.equal(visible, answer);
      const citations = new Map(reply.citations.map((c) => [c.sourceId, c]));
      assert.deepEqual(new Set(citations.keys()), new Set(['ref-17', guide.id]));
      const publicHealth = citations.get('ref-17');
      assert.equal(publicHealth.publisher, 'Health New Zealand');
      assert.equal(publicHealth.url, guide.url);
      assert.ok(context.sources.some((s) => s.sourceId === 'ref-17' &&
        s.checkedOn === publicHealth.checkedOn && s.text.includes(publicHealth.quote)));
      const advice = citations.get(guide.id);
      assert.equal(advice.publisher, 'Home Veritas');
      assert.match(advice.quote, /assessment and advice from qualified professionals/);
      assert.ok(guide.answer.includes(advice.quote));
    }
  }
});

test('the source-only fallback preserves ranked consent evidence on a mixed hazard follow-up', async () => {
  const pill = answers.find((a) => a.id === 'inspect-1');
  const context = contextFor([{ ...pill, citations: [{ sourceId: pill.id }] }],
    'Could asbestos in that roof affect building consent requirements?');
  const ranked = [...new Set(context.sources.map((s) => s.sourceId))].slice(0, 2);
  assert.ok(ranked.includes('ref-10'));
  for (const error of ['Model unavailable', '3036: quota exceeded']) {
    const reply = await ask({ AI: { run: async () => { throw Error(error); } } }, context);
    assert.equal(reply.mode, 'sources');
    assert.deepEqual(reply.citations.slice(0, 2).map((c) => c.sourceId), ranked);
    assert.equal(Boolean(reply.availability), error.startsWith('3036'));
  }
});

test('an optional guide citation cannot displace explicit sources or sections at the display limit', () => {
  const sources = ['A first passage.', 'B passage.', 'C passage.', 'A second passage.', 'Guide advice.']
    .map((text, i) => ({ key: 'S' + (i + 1), sourceId: ['a', 'b', 'c', 'a', 'guide'][i], text, quote: text }));
  sources[0].companion = sources[4];
  const reply = readAnswer(JSON.stringify({ answer: 'Compare the three references.',
    sources: ['S1', 'S2', 'S3', 'S4'] }), sources);
  assert.deepEqual(reply.citations.map((c) => c.sourceId), ['a', 'b', 'c']);
  assert.equal(reply.citations[0].additionalQuotes[0].quote, 'A second passage.');
});

test('an explicit topic change after the LIM pill retrieves evidence for the new topic', () => {
  const pill = answers.find((answer) => answer.id === 'inspect-1');
  const history = [{ ...pill, citations: [{ sourceId: pill.id }] }];
  for (const [question, title, evidence] of [
    [
      'After that, how do I compare the two reports from my mortgage broker about fixed and floating rates?',
      /Types of mortgages/i,
      /Fixed provides.+Floating rates/i,
    ],
    [
      'After that, how do I compare the two reports from my real estate agent about sale agreements?',
      /agent/i,
      /written agreement/i,
    ],
  ]) {
    const context = contextFor(history, question);
    assert.equal(context.previous[0].question, pill.question);
    assert.ok(
      context.sources.some((source) =>
        source.kind === 'reference' &&
        context.linkedUrls.includes(source.url) &&
        title.test(source.title),
      ),
      question,
    );
    assert.ok(
      context.sources.some((source) => source.kind === 'guide' && evidence.test(source.text)),
      question,
    );
  }
});

test('selected excerpts from different sections of one source appear together', () => {
  const pill = answers.find((a) => a.id === 'inspect-1');
  const { sources } = contextFor([{ ...pill, citations: [{ sourceId: pill.id }] }],
    'Which of those records identifies the owner and where are the original plans?');
  const title = sources.find((s) => /legal owner/i.test(s.quote) && s.section === 'Title search');
  const plans = sources.find((s) => /original plans/i.test(s.quote));
  const reply = readAnswer(JSON.stringify({
    answer: 'Check the title for ownership and the property file for the plans.',
    sources: [title.key, plans.key, plans.key],
  }), sources);
  assert.equal(reply.citations.length, 1);
  assert.equal(reply.citations[0].quote, title.quote);
  assert.deepEqual(reply.citations[0].additionalQuotes, [
    { quote: plans.quote, shortened: plans.shortened, section: plans.section },
  ]);
});

test('an interactive lookup has a link and no invented publisher quotation', () => {
  const context = contextFor([], 'Where can I find the Auckland flood map?');
  const s = context.sources.find((s) => s.kind === 'lookup');
  assert.equal(s.sourceId, 'ref-1');
  assert.equal(s.quote, '');
});

test('the publisher, quote, date and URL come from the selected local passage', () => {
  const s = contextFor([], 'What should I check at an open home?').sources[0];
  const result = readAnswer(
    JSON.stringify({
      answer: 'Read the passage.',
      sources: [s.key],
      url: 'https://example.org',
      quote: 'invented',
    }),
    [s],
  );
  assert.equal(result.citations[0].quote, s.quote);
  assert.equal(result.citations[0].url, s.url);
  assert.equal(result.citations[0].checkedOn, s.checkedOn);
  assert.throws(() =>
    readAnswer(JSON.stringify({ answer: 'Made up.', sources: ['BAD'] }), [s]),
  );
  assert.throws(() =>
    readAnswer(
      JSON.stringify({
        answer: 'They say “quote that does not exist in this article”.',
        sources: [s.key],
      }),
      [s],
    ),
  );
});

test('unknown evidence and unavailable inference degrade to labelled excerpts', async () => {
  const context = contextFor([], 'When should I talk to a lawyer?');
  const env = {
    AI: {
      async run(model, args) {
        assert.equal(model, '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
        assert.equal(
          JSON.parse(args.messages[1].content).question,
          context.question,
        );
        return {
          response: JSON.stringify({
            answer: 'Unknown source',
            sources: ['invalid'],
          }),
        };
      },
    },
  };
  assert.equal((await ask(env, context)).mode, 'sources');
  assert.equal((await ask({}, context)).mode, 'sources');
  assert.equal(
    (await ask(env, { question: 'unrelated', sources: [], previous: [] })).mode,
    'insufficient',
  );
});

test('daily neuron exhaustion shows the next NZ reset and keeps the matching sources', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const context = contextFor([], 'What does a LIM tell me?');
  const failure = (message) => ({
    AI: { async run() { throw Error(message); } },
  });
  for (const [now, expected, message] of [
    ['2026-11-20T23:59:59Z', 'Saturday 21 November at 1 pm', '3036: Account limited'],
    ['2026-04-04T23:59:59Z', 'Sunday 5 April at 12 pm', '3036: Account limited'],
    ['2026-09-26T23:59:59Z', 'Sunday 27 September at 1 pm', '3036: Account limited'],
    ['2026-06-30T00:00:00Z', 'Wednesday 1 July at 12 pm', 'You have used up your daily free allocation of 10,000 neurons.'],
  ]) {
    t.mock.timers.setTime(Date.parse(now));
    const reply = await ask(failure(message), context);
    assert.equal(reply.mode, 'sources');
    // ICU versions differ on the comma between the weekday and the date.
    assert.equal(reply.answer.replace(/,(?= \d)/u, ''), `Chat is unavailable until ${expected} (New Zealand time).`);
    const reset = Date.parse(reply.availability.reopensAt);
    assert.ok(reset > Date.now() && reset <= Date.now() + 86_400_000);
    assert.equal(reset % 86_400_000, 0);
    assert.ok(reply.availability.quickAnswers.length > 0);
    assert.ok(reply.citations.length > 0);
    for (const ref of reply.citations) {
      const source = context.sources.find((s) => s.sourceId === ref.sourceId);
      assert.equal(ref.url, source.url);
      assert.equal(ref.quote, source.quote);
    }
  }
  const busy = await ask(failure('3040: Capacity temporarily exceeded'), context);
  assert.match(busy.answer, /couldn’t verify/);
  assert.equal(busy.availability, undefined);
});

test('buyer input cannot select an external model URL', async () => {
  const context = contextFor([], 'What does a LIM tell me?');
  const original = globalThis.fetch;
  let called = false;
  globalThis.fetch = () => {
    called = true;
    throw Error('no network');
  };
  try {
    const reply = await ask(
      { OLLAMA_URL: 'https://example.org', OLLAMA_MODEL: 'unused' },
      context,
    );
    assert.equal(called, false);
    assert.equal(reply.mode, 'sources');
  } finally {
    globalThis.fetch = original;
  }
});

test('a local model redirect never forwards the conversation', async (t) => {
  const context = contextFor([], 'What does a LIM tell me?');
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.redirect('https://example.org'),
  );
  const reply = await ask(
    { OLLAMA_URL: 'http://localhost', OLLAMA_MODEL: 'test' },
    context,
  );
  assert.equal(reply.mode, 'sources');
  assert.equal(request.mock.callCount(), 1);
  assert.equal(request.mock.calls[0].arguments[1].redirect, 'manual');
});
