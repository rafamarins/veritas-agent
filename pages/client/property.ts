import { isRecord } from './model.ts';

const findings = {
  flow: {
    label: 'Flooding and flow paths',
    subject: 'a flood plain, flood prone area or overland flow path',
    question: 'What should I check about drainage and heavy rain at the viewing?',
  },
  stormwater: {
    label: 'Stormwater',
    subject: 'a stormwater feature',
    question: 'Before planning an extension, what should I ask the council about drains and consents?',
  },
  landslide: {
    label: 'Shallow landslides (moderate or higher)',
    subject: 'moderate or higher shallow landslide susceptibility',
    question: 'What reports should I ask for about the slope, and who can assess it?',
  },
  zoning: {
    label: 'Base zoning',
    subject: 'the base zone at the address point',
    question: 'How can I check what could be built next door and whether any development is planned?',
  },
};
export const labels = { mapped: 'Mapped', 'no-match': 'No match', unknown: 'Unknown' };
type Finding = keyof typeof findings;
type Status = keyof typeof labels;
export type Checks = Map<Finding, Status>;
const ids = Object.keys(findings) as Finding[];

export function parseProperty(data: unknown): Checks | null {
  if (!isRecord(data) || data.type !== 'veritas:property' || data.version !== 1 ||
      data.region !== 'auckland' || Object.keys(data).length !== 4 ||
      !Array.isArray(data.checks) || data.checks.length !== ids.length ||
      Object.keys(data.checks).length !== ids.length) return null;
  const checks: Checks = new Map();
  for (const entry of data.checks) {
    if (!isRecord(entry) || Object.keys(entry).length !== 2) return null;
    const id = ids.find(key => key === entry.id);
    const status = entry.status;
    if (!id || checks.has(id) ||
        (status !== 'mapped' && status !== 'no-match' && status !== 'unknown')) return null;
    checks.set(id, status);
  }
  return checks;
}

export function propertyOptions(checks: Checks) {
  const options = [];
  for (const id of ids) {
    const status = checks.get(id)!;
    const { label, subject, question } = findings[id];
    const result = {
      mapped: (id === 'zoning' ? 'identified ' : 'flagged ') + subject,
      'no-match': 'found no match for ' + subject,
      unknown: 'couldn’t confirm ' + subject,
    }[status];
    const caveat = id === 'flow' && status !== 'mapped' ? ' Flooding is still possible.' : '';
    const draft = `My Auckland map check ${result}.${caveat} ${question}`;
    options.push({ label, question, draft, status });
  }
  const documents = 'What should I compare in the LIM and property file? What if consent records are missing?';
  options.push({
    label: 'Missing documents', question: documents,
    draft: 'I’m looking at a home in Auckland. ' + documents, status: null,
  });
  return options;
}
