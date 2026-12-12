import answers from './guide/answers.json' with { type: 'json' };
import cards from './guide/cards.json' with { type: 'json' };
import catalog from '../sources/references.json' with { type: 'json' };
import reviewedPassages from '../sources/reviewed-passages.json' with { type: 'json' };
import snapshot from './guide/reference-index.json' with { type: 'json' };

const lookupTopics = [
  [
    'ref-1',
    /(?:auckland.*flood|flood.*(?:map|viewer|auckland))/iu,
    'Look up mapped flood information in Auckland.',
  ],
  [
    'ref-3',
    /(?:title|land) (?:search|register|records?)|(?:find|order|request).*record of title/iu,
    'Search Land Information New Zealand for a record of title.',
  ],
  [
    'ref-5',
    /(?:licen[cs]|register).*agent|agent.*(?:licen[cs]|register)/iu,
    'Use the Real Estate Authority public register to check an agent.',
  ],
  [
    'ref-12',
    /do i need (?:a )?(?:building )?consent|can i build|consent checker/iu,
    'Open MBIE’s building consent tool to check a proposed project.',
  ],
];
const guideUrl = 'https://rafael.co.nz/outros/home-veritas/';
export const reviewQuestions = new Map(answers.map((a) => [a.id, a.question]));
const stop = new Set(
  (
    'a an the at or our of to in for by it is my us I me was am are and have has those can could would should how when why which what that this with about from home house property buying buyer tell please said ask asked does do did know take there also other should checks check any important next specific confirm really need having only mentioned says can might kind type la se da de um uma o ao minha na na em e y del por ' +
    'para una uma como los las que dos das por una meu minha casa sobre'
  )
    .toLowerCase()
    .split(/\s+/),
);
const synonyms = {
  conselho: 'council',
  seguro: 'insurance',
  coverage: 'insurance',
  insure: 'insurance',
  cover: 'insurance',
  lawyers: 'lawyer',
  advogado: 'lawyer',
  abogado: 'lawyer',
  leilao: 'auction',
  subasta: 'auction',
  vistoria: 'inspection',
  inspecao: 'inspection',
  inspeccion: 'inspection',
  relatorio: 'report',
  inspector: 'inspection',
  inspections: 'inspection',
  visita: 'viewing',
  visitar: 'viewing',
  garagem: 'garage',
  garaje: 'garage',
  deposito: 'deposit',
  telhado: 'roof',
  solicitor: 'lawyer',
  permisos: 'consent',
  consents: 'consent',
  approvals: 'approval',
  alterations: 'alteration',
  records: 'record',
  agents: 'agent',
  conversion: 'alteration',
  leaky: 'leak',
};
function terms(value) {
  const plain = value
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/open (?:home|house)|home visit/g, 'viewing')
    .replace(
      /\b(property fil(?:e|es)|council (?:records?|files?))\b/g,
      '$& councilrecord consent plans',
    )
    .replace(
      /\b(converted|conversion|conversions|alterations)\b/g,
      '$& alteration consent',
    )
    .replace(/\b(flooding|floods)\b/g, 'flood')
    .replace(/where (?:should i|do i|to) start|first steps/g, 'journey')
    .replace(/signed off|sign.off/g, 'signoff consent completion')
    .replace(/code compliance certificate/g, 'code compliance certificate ccc')
    .replace(/land information memorandum/g, 'land information memorandum lim');
  const tokens = plain.match(/[a-z\d]+/g) ?? [];
  for (const run of plain.match(/\p{Script=Han}+/gu) ?? []) {
    for (let i = 0; i < run.length - 1; i++) tokens.push(run.slice(i, i + 2));
  }
  return new Set(
    tokens
      .filter((t) => t.length > 1 && !stop.has(t))
      .map((t) => synonyms[t] ?? t),
  );
}
const guide = [
  ...answers.map((a) => ({
    id: a.id,
    title: a.question,
    text: a.answer,
    url: guideUrl,
    links: [a.url],
    keywords: Object.values(a.translations)
      .map((t) => t.question)
      .join(' '),
  })),
  ...cards.map((c) => ({
    id: c.id,
    title: c.question,
    text: c.answer,
    url: guideUrl + '#/' + c.id,
    links: c.links,
    keywords: c.topic,
  })),
].map((g) => ({
  ...g,
  sourceId: g.id,
  publisher: 'Home Veritas',
  kind: 'guide',
}));

const refs = new Map(catalog.map((r) => [r.id, r]));
const official = snapshot.records.flatMap((r) => {
  const ref = refs.get(r.id);
  return r.passages.map((p, i) => ({
    id: r.id + '.' + i,
    sourceId: r.id,
    title: ref.title,
    publisher: ref.publisher,
    url: ref.url,
    kind: 'reference',
    checkedOn: p.checkedOn ?? r.checkedOn,
    section: p.heading,
    text: p.text,
    keywords: ref.publisher + ' ' + p.heading,
  }));
});

// Pin the publisher evidence for a comparison from the LIM quick answer. The
// buyer can refer to either check without repeating the names in the next turn.
const inspectionGuide = guide.find((doc) => doc.id === 'inspect-1');
const inspectionEvidence = ['ref-31', 'ref-39'].flatMap((id) =>
  reviewedPassages[id].map(({ text, quote }) => {
    const passage = official.find((doc) =>
      doc.sourceId === id && doc.text.includes(text),
    );
    if (!passage) throw Error('Missing reviewed inspection evidence: ' + id);
    return { ...passage, text, quote };
  }),
);

// A comparison already covers these subjects. Look for additional named topics
// in the buyer's follow-up without matching the same roof or council terms again.
const inspectionTerms = terms([inspectionGuide.title, inspectionGuide.text,
  ...inspectionEvidence.map((doc) => doc.text)].join(' '));
const referenceByUrl = new Map(catalog.map((ref) => [ref.url, ref]));
const titleStopWords = new Set(['if', 'you', 'your']);
const guideReferences = new Map(guide.map((doc) => {
  const names = terms(doc.title);
  const links = doc.links.map((url) => {
    const ref = referenceByUrl.get(url);
    const title = terms(ref?.title ?? '').difference(titleStopWords);
    const topics = title.union(terms(ref?.excerpt ?? '').intersection(names).difference(titleStopWords));
    return { url, topics, title };
  });
  return [doc.id, links];
}));

// Document frequency downweights words shared by most of the guide, such as "bank" or "buy".
function searchIndex(documents) {
  const frequency = new Map();
  const rows = documents.map((doc) => {
    const weights = new Map();
    for (const [value, weight] of [
      [doc.text, 1],
      [doc.keywords, 1.8],
      [doc.title, 3],
    ])
      for (const term of terms(value)) weights.set(term, weight);
    for (const term of weights.keys())
      frequency.set(term, (frequency.get(term) ?? 0) + 1);
    return { doc, weights };
  });
  const rarity = new Map(
    [...frequency].map(([term, count]) => [
      term,
      Math.log(1 + (rows.length - count + 0.5) / (count + 0.5)),
    ]),
  );
  return (query, related = new Set()) =>
    rows.map(({ doc, weights }) => {
      let score = 0;
      for (const term of query)
        score += (weights.get(term) ?? 0) * (rarity.get(term) ?? 0);
      for (const term of related)
        if (!query.has(term))
          score += 0.47 * (weights.get(term) ?? 0) * (rarity.get(term) ?? 0);
      return { doc, score };
    });
}
// Keep the reviewed auction rule available when passages about conditional
// pre-approval or bidding mechanics score higher on overlapping terms.
const excerpts = new Map(official
  .filter((doc) => doc.text === refs.get(doc.sourceId).excerpt)
  .map((doc) => [doc.sourceId, doc]));
const auctionFinance = ['ref-32', 'ref-36'].map((id) => excerpts.get(id));

const drainage = new Set(['stormwater', 'drainage', 'drains', 'drain']);
const drainageFollowUp = new Set([...drainage, 'who', 'they', 'them', 'then', 'else', 'same', 'still']);
const propertyTopics = [
  [new Set(['overland', 'flood']), ['ref-49', 'ref-52']],
  [new Set(['landslide', 'landslides', 'slope', 'slopes', 'geotechnical']), ['ref-50']],
  [new Set(['zoning', 'unitary', 'neighbouring', 'development']), ['ref-51', 'ref-53']],
  [drainage, ['ref-52']],
  [new Set(['extension', 'extend', 'extensions']), ['ref-10', 'ref-39']],
  [new Set(['lim', 'councilrecord']), ['ref-39', 'ref-9']],
];

// MBIE drainage advice is national. Trace a short follow-up back to an Auckland
// question before treating the citation as evidence of a property check.
function continuesDrainage(query, messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (!query.isSubsetOf(drainageFollowUp)) return false;
    const message = messages[i];
    query = terms(message.question);
    if (query.has('auckland')) return !query.isDisjointFrom(drainage);
    if (!message.citations.some((c) => c.sourceId === 'ref-52')) return false;
  }
  return false;
}

function propertySources(query, related, previousIds, messages) {
  const prior = ['ref-49', 'ref-50', 'ref-51', 'ref-53'].filter((id) => previousIds.has(id));
  if (!query.has('auckland') && !related.has('auckland') && !prior.length) {
    return previousIds.has('ref-52') && continuesDrainage(query, messages) ? ['ref-52'] : [];
  }
  for (const focus of [query, related]) {
    const matches = propertyTopics.flatMap(([words, ids]) => words.isDisjointFrom(focus) ? [] : ids);
    if (matches.length) return [...new Set(matches)].slice(0, 7);
  }
  return prior;
}

const auctionTerms = new Set(['auction', 'auctions']);
const financeTerms = new Set(['finance', 'finances', 'financing', 'funding', 'bank', 'lender', 'loan', 'mortgage', 'approval']);
const rankGuides = searchIndex(guide);
const rankReferences = searchIndex(official);
const recentIntent =
  /\b(it|that|those|this|same|they|then|instead|still|mentioned|did i|did we|isso|essa|esse|disso|ellos|esto|eso)\b|那|这个/iu;
const comparisonIntent =
  /\b(?:you (?:just )?compared|(?:the|those|these) two (?:checks|reports|documents)|the (?:other|first|second) (?:check|one|report|document)|both of (?:them|those))\b/iu;
const inspectionSubject =
  /\b(?:roof|inspection|inspector|lim|title|property file|ownership|plans)\b/iu;
const competingTopic =
  /\b(?:mortgages?|lenders?|brokers?|fixed (?:or|and|versus|vs\.?|to) floating|interest rates?|insurance|insurers?|insurability|insurable|kiwisaver|deposits?|easements?|covenants?|flood(?:ing|s)?|natural hazards?)\b/iu;
const recallIntent =
  /\b(did i (?:say|tell|mention)|did we (?:discuss|say)|i mentioned|remind me|qual (?:rua|endereco)|que te dije)\b/iu;
const byScore = (a, b) => b.score - a.score;
function excerpt(text) {
  const quote = text.split(/\s+/u).slice(0, 25).join(' ');
  return { quote, shortened: quote.length < text.length };
}

function quotation(text, query, useOpening = false) {
  const sentences = text.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/gu) ?? [text];
  if (useOpening) return excerpt(sentences.slice(0, 2).join('').trim());
  const ranked = sentences
    .map((s) => {
      const tokens = terms(s);
      return {
        text: s.trim(),
        score: [...query].filter((t) => tokens.has(t)).length,
      };
    })
    .filter((s) => s.text.length > 14)
    .sort(byScore);
  const sentence = ranked[0]?.text ?? text;
  return excerpt(sentence);
}

export function contextFor(messages, question) {
  const last = messages.at(-1);
  const query = terms(question);
  const comparison = comparisonIntent.test(question);
  const fromInspectionPill = last?.question === inspectionGuide.title &&
    last.citations.some((source) => source.sourceId === inspectionGuide.id);
  // A named topic can override an ambiguous reference such as “the two reports”.
  const changedTopic = fromInspectionPill && competingTopic.test(question);
  const contextual = last && !changedTopic &&
    (comparison || recentIntent.test(question) || query.size < 3);
  const inspectionFollowUp = fromInspectionPill && contextual &&
    (inspectionSubject.test(question) ||
      /\byou (?:just )?compared\b/iu.test(question) ||
      (comparison && query.size <= 3));
  const related = contextual ? terms(last.question) : new Set();
  // In a document comparison “cover” means describe, not insurance.
  const newTerms = inspectionFollowUp
    ? terms(question.replace(/\b(reports?|checks?|documents?|one) cover\b/giu, '$1')).difference(inspectionTerms)
    : null;
  // A card may link to several publishers. A match on its asbestos reference
  // does not make the same card’s council permit references relevant.
  const topGuides = rankGuides(query, related)
    .filter(({ score }) => score > 0)
    .sort(byScore)
    .map(({ doc }) => ({
      doc,
      urls: newTerms
        ? guideReferences.get(doc.id)
            .filter(({ topics, title }) =>
              !newTerms.isDisjointFrom(topics) || (title.size && title.isSubsetOf(query)))
            .map(({ url }) => url)
        : doc.links,
    }))
    .filter(({ urls }) => urls.length)
    .slice(0, 4);
  const topicGuide = topGuides.find(({ doc }) => reviewQuestions.has(doc.id))?.doc;
  const followUpGuide = inspectionFollowUp ? topicGuide : undefined;
  const linked = new Set(topGuides.slice(0, 3).flatMap(({ urls }) => urls));
  const previousIds = new Set(
    contextual ? last.citations.map((c) => c.sourceId) : [],
  );
  const expanded = new Set(related);
  // The guide's translated questions connect non-English queries to English primary sources.
  for (const { doc } of topGuides.slice(0, 2))
    for (const t of terms(doc.title)) expanded.add(t);
  const ranked = rankReferences(query, expanded);
  for (const row of ranked) {
    if (linked.has(row.doc.url)) row.score += 3;
    if (previousIds.has(row.doc.sourceId)) row.score += 5;
  }
  // The general guide cards don't link to every checked map excerpt.
  const propertyIds = inspectionFollowUp ? [] : propertySources(query, related, previousIds, messages);
  const picked = !inspectionFollowUp && !query.isDisjointFrom(auctionTerms) && !query.isDisjointFrom(financeTerms)
    ? [...auctionFinance]
    : propertyIds.map((id) => excerpts.get(id));
  const perPage = new Map();
  for (const passage of picked) {
    linked.add(passage.url);
    perPage.set(passage.url, (perPage.get(passage.url) ?? 0) + 1);
  }
  // Keep space for current-topic evidence independently of the six short
  // comparison passages. Show it first, including in the source-only fallback.
  const rankLimit = inspectionFollowUp ? 3 : 7;
  for (const { doc, score } of ranked.sort(byScore)) {
    if (score <= 0 || picked.length >= rankLimit) break;
    if (inspectionFollowUp && (!linked.has(doc.url) || inspectionEvidence.some((s) => s.id === doc.id))) continue;
    const count = perPage.get(doc.url) ?? 0;
    if (count >= 2 || picked.includes(doc)) continue;
    picked.push(doc);
    perPage.set(doc.url, count + 1);
  }
  if (inspectionFollowUp) {
    picked.push(...inspectionEvidence);
    for (const source of inspectionEvidence) linked.add(source.url);
  }
  const guides = topGuides.slice(0, 3).map((r) => r.doc);
  if (inspectionFollowUp && !guides.includes(inspectionGuide)) guides.push(inspectionGuide);
  picked.push(...guides);
  for (const [id, match, description] of lookupTopics) {
    if (match.test(question)) {
      const ref = refs.get(id);
      picked.unshift({
        ...ref,
        sourceId: id,
        kind: 'lookup',
        text: description,
      });
    }
  }
  const previous = messages.slice(-6);
  const older = messages
    .slice(0, -6)
    .map((m) => ({
      doc: m,
      score: [...terms(m.question)].filter((t) => query.has(t)).length,
    }))
    .filter((r) => r.score > 0)
    .sort(byScore)
    .slice(0, 2)
    .map((r) => r.doc);
  const history = [...older, ...previous];
  if (recallIntent.test(question)) {
    for (const m of history)
      picked.push({
        id: m.id,
        sourceId: m.id,
        kind: 'memory',
        publisher: 'You',
        title: 'Earlier message',
        text: m.question,
      });
  }
  const focus = new Set([...query, ...related]);
  return {
    question,
    topic: topicGuide?.id ?? (inspectionFollowUp ? inspectionGuide.id : undefined),
    followUpGuide: followUpGuide && { id: followUpGuide.id, referenceUrl: followUpGuide.links[0] },
    ...(propertyIds.length && { propertyChecks: true }),
    linkedUrls: [...linked],
    previous: history.map(({ question, answer }) => ({ question, answer })),
    sources: picked.map((doc, i) => {
      const { quote, shortened } =
        doc.kind === 'lookup'
          ? { quote: '', shortened: false }
          : doc.quote
            ? { quote: doc.quote, shortened: false }
            : quotation(doc.text, focus, doc === followUpGuide);
      return {
        key: 'S' + (i + 1),
        sourceId: doc.sourceId,
        kind: doc.kind,
        publisher: doc.publisher,
        title: doc.title,
        url: doc.url,
        checkedOn: doc.checkedOn,
        section: doc.section,
        text: doc.text,
        quote,
        shortened,
      };
    }),
  };
}
