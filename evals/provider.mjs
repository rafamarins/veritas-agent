import index from '../src/guide/reference-index.json' with { type: 'json' };
import catalogue from '../sources/references.json' with { type: 'json' };
import answers from '../src/guide/answers.json' with { type: 'json' };
import cards from '../src/guide/cards.json' with { type: 'json' };
import { appURL } from '../test/local-app.mjs';
import { readChat } from '../pages/public/stream.js';

const guideURL = 'https://rafael.co.nz/outros/home-veritas/';
const guide = new Map([
  ...answers.map(({ id, answer }) => [id, { url: guideURL, text: answer }]),
  ...cards.map(({ id, answer }) => [id, { url: guideURL + '#/' + id, text: answer }]),
]);

// Verify each displayed quotation, including extra passages grouped under a link.
export function evidence(citations, history) {
  const result = {
    citationCount: citations.length,
    publisherQuotes: {},
    guideQuotes: {},
    lookupSourceIds: [],
    memorySourceIds: [],
    invalidCitations: [],
  };
  for (const citation of citations) {
    const { sourceId, kind, url, publisher } = citation;
    const reference = catalogue.find((r) =>
      r.id === sourceId && r.url === url && r.publisher === publisher
    );
    const quotes = [citation, ...(citation.additionalQuotes ?? [])].map((q) => q.quote);
    const supportedBy = (text) => quotes.every((q) => q?.trim() && text?.includes(q));
    if (kind === 'reference' && reference && reference.kind !== 'lookup') {
      const record = index.records.find((r) => r.id === sourceId && r.url === url);
      const verified = quotes.every((q) =>
        q?.trim() && record?.passages.some((p) =>
          (p.checkedOn ?? record.checkedOn) === citation.checkedOn && p.text.includes(q)
        )
      );
      if (verified) {
        result.publisherQuotes[sourceId] = [...(result.publisherQuotes[sourceId] ?? []), ...quotes];
        continue;
      }
    }
    if (kind === 'lookup' && reference?.kind === 'lookup' &&
        quotes.length === 1 && citation.quote === '') {
      result.lookupSourceIds.push(sourceId);
      continue;
    }
    if (kind === 'memory' && publisher === 'You' &&
        history.some((turn) => turn.id === sourceId && supportedBy(turn.question))) {
      result.memorySourceIds.push(sourceId);
      continue;
    }
    const entry = guide.get(sourceId);
    if (kind === 'guide' && publisher === 'Home Veritas' &&
        entry?.url === url && supportedBy(entry?.text)) {
      result.guideQuotes[sourceId] = [...(result.guideQuotes[sourceId] ?? []), ...quotes];
      continue;
    }
    result.invalidCitations.push(sourceId || kind || 'unknown');
  }
  return result;
}

export default class VeritasProvider {
  id() {
    return 'veritas-agent-local';
  }
  async callApi(question, context) {
    const history = context.vars.history ?? [];
    const response = await fetch(new URL('api/chat', appURL), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/x-ndjson',
      },
      redirect: 'error',
      body: JSON.stringify({ question, history, cache: 'bypass' }),
      signal: AbortSignal.timeout(145000),
    });
    if (!response.ok)
      return { error: 'Local chat returned HTTP ' + response.status };
    const { mode, answer, citations } = await readChat(response.body);
    return {
      output: JSON.stringify({ mode, answer, ...evidence(citations, history) }),
    };
  }
}
