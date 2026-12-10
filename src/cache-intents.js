import answers from './guide/answers.json' with { type: 'json' };

// Each pattern describes an entire general question. Unrecognised words may
// change who, which property, when, or what the buyer is asking about.
const englishParaphrases = {
  'deposit-3': /^do i pay (?:the|a) (?:sale|sales|contract) deposit (?:on top of|in addition to) (?:my|the) (?:bank|mortgage) deposit$/u,
  'search-9': /^what should (?:i|a buyer) (?:look for|look out for|check|notice|pay attention to) (?:at|during) (?:an open (?:home|house)|a (?:home|property) viewing)$/u,
  'inspect-1': /^(?:(?:what is|what's) the difference between (?:a lim and a building inspection|a building inspection and a lim)|can a lim replace a building inspection)$/u,
  'offer-7': /^(?:which items|which chattels) (?:are normally included in|usually come with) (?:a house sale|a property sale)$/u,
  'mortgage-1': /^(?:(?:what is|what's) the difference between (?:principal and interest|interest and principal)|what do principal and interest mean)(?: (?:on|for) a (?:mortgage|home loan))?$/u,
  'settlement-1': /^(?:what (?:usually |normally )?happens on (?:settlement day|the day of settlement)|(?:what is|what's|can you explain|explain) the settlement day process)$/u,
  'settlement-2': /^what should (?:i|a buyer) (?:check|look for) (?:at|during) (?:a|the) pre[- ]settlement (?:inspection|walk[- ]through)$/u,
  'agents-1': /^who (?:does (?:the|a) (?:selling|listing) agent (?:represent|work for)|is (?:the|a) (?:selling|listing) agent working for)$/u,
};

function normalise(question) {
  return question.normalize('NFC').toLowerCase().trim()
    .replace(/\s+/gu, ' ')
    .replace(/’/gu, "'")
    .replace(/\s*[?.!？！。]$/u, '');
}

const exact = new Map();
const paraphrases = [];
for (const [topic, pattern] of Object.entries(englishParaphrases)) {
  const entry = answers.find((answer) => answer.id === topic);
  if (!entry) throw Error('Missing public cache question: ' + topic);
  const english = { topic, locale: 'en', question: entry.question, sourceUrl: entry.url };
  exact.set(normalise(entry.question), english);
  paraphrases.push({ pattern, intent: english });
  for (const [locale, { question }] of Object.entries(entry.translations)) {
    exact.set(normalise(question), { ...english, locale, question });
  }
}

export function matchCacheIntent(question, history = []) {
  if (typeof question !== 'string' || !Array.isArray(history) || history.length) return null;
  const text = normalise(question);
  return exact.get(text) ?? paraphrases.find(({ pattern }) => pattern.test(text))?.intent ?? null;
}
