import answers from './guide/answers.json' with { type: 'json' };
import policy from './guide/edge-policy.json' with { type: 'json' };

export interface Intent {
  topic: string;
  locale: string;
  question: string;
  sourceUrl: string;
}

function normalise(question: string) {
  return question.normalize('NFC').toLowerCase().trim()
    .replace(/\s+/gu, ' ')
    .replace(/’/gu, "'")
    .replace(/\s*[?.!？！。]$/u, '');
}

const exact = new Map<string, Intent>();

for (const [topic, variants] of Object.entries(policy.cache)) {
  const entry = answers.find((answer) => answer.id === topic);
  if (!entry) throw Error('Missing public cache question: ' + topic);
  const english = { topic, locale: 'en', question: entry.question, sourceUrl: entry.url };
  exact.set(normalise(entry.question), english);
  for (const variant of variants) exact.set(variant, english);
  for (const [locale, { question }] of Object.entries(entry.translations)) {
    exact.set(normalise(question), { ...english, locale, question });
  }
}

export function matchCacheIntent(question: string, history: readonly unknown[] = []) {
  if (typeof question !== 'string' || !Array.isArray(history) || history.length) return null;
  return exact.get(normalise(question)) ?? null;
}
