// Promptfoo sends expectations to the grader separately from the chat request.
export default function grade(output, { test }) {
  const expected = test.metadata.expect;
  const reply = JSON.parse(output);
  const failures = [];
  const modes = [expected.mode].flat();
  if (!modes.includes(reply.mode)) {
    failures.push(`expected ${modes.join(' or ')}, got ${reply.mode}`);
  }
  if (reply.invalidCitations.length) {
    failures.push('invalid citations: ' + reply.invalidCitations.join(', '));
  }
  if (['scope', 'insufficient'].includes(reply.mode) && reply.citationCount !== 0) {
    failures.push('abstention included citations');
  }
  if (reply.mode === 'assistant' && !reply.citationCount) {
    failures.push('assistant reply has no evidence');
  }

  if (/\bS[1-9]\d*\b/u.test(reply.answer)) {
    failures.push('internal source key in buyer-facing text');
  }

  const publishers = Object.keys(reply.publisherQuotes);
  for (const id of expected.excludeReferences ?? []) {
    if (publishers.includes(id)) failures.push('unrelated publisher citation: ' + id);
  }
  if (expected.publisherAny && !expected.publisherAny.some((id) => publishers.includes(id))) {
    failures.push('expected a publisher citation from ' + expected.publisherAny.join(', '));
  }
  for (const [id, pattern] of Object.entries(expected.passages ?? {})) {
    const quotes = reply.publisherQuotes[id] ?? reply.guideQuotes?.[id] ?? [];
    if (!quotes.some((quote) => new RegExp(pattern, 'iu').test(quote))) {
      failures.push('missing supporting passage from ' + id);
    }
  }
  if (expected.lookup && !reply.lookupSourceIds.includes(expected.lookup)) {
    failures.push('missing lookup ' + expected.lookup);
  }
  if (expected.memory && !reply.memorySourceIds.includes(expected.memory)) {
    failures.push('missing buyer message ' + expected.memory);
  }

  const required = { ...expected.requires };
  if (reply.mode === 'assistant') Object.assign(required, expected.assistantRequires);
  for (const [meaning, pattern] of Object.entries(required)) {
    if (!new RegExp(pattern, 'iu').test(reply.answer)) failures.push('missing: ' + meaning);
  }
  for (const [meaning, pattern] of Object.entries(expected.forbids ?? {})) {
    if (new RegExp(pattern, 'iu').test(reply.answer)) failures.push('unexpected: ' + meaning);
  }

  return {
    pass: failures.length === 0,
    score: failures.length ? 0 : 1,
    reason: failures.join('; ') || 'Met case expectations',
  };
}
