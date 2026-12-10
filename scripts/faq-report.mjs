import { readdir, readFile, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { quickTopics } from '../src/chat-availability.js';
import guides from '../src/guide/answers.json' with { type: 'json' };

const results = new URL('../test-results/', import.meta.url);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const literal = (text) => "'" + text.replaceAll("'", "''") + "'";

export function faqReportSql(excludedReceipts = []) {
  if (!excludedReceipts.every((id) => typeof id === 'string' && uuid.test(id)))
    throw new Error('Expected a UUID for each excluded test receipt.');
  const published = new Set(quickTopics.map(({ id }) => id));
  const candidates = guides.filter(({ id }) => !published.has(id));
  const catalog = candidates.map(({ id, question, url }) =>
    '    (' + [id, question, url].map(literal).join(', ') + ')',
  );
  const receipts = [...new Set(excludedReceipts.map((id) => id.toLowerCase()))];
  const exclude = receipts.length ? '\n    AND id NOT IN (' + receipts.map(literal).join(', ') + ')' : '';

  // Attach public guide labels after aggregating the indexed receipt date range.
  return `-- FAQ candidates over 30 UTC dates; ${receipts.length} known test receipts excluded.
WITH demand AS (
  SELECT topic, COUNT(*) AS requests, COUNT(DISTINCT day) AS active_days,
         SUM(mode = 'cached') AS cache_hits, SUM(vote = -1) AS downvotes
  FROM replies
  WHERE day BETWEEN date('now', '-29 days') AND date('now')
    AND topic IS NOT NULL${exclude}
  GROUP BY topic
  HAVING COUNT(DISTINCT day) >= 3
), guide(topic, question, source_url) AS (
${catalog.length ? '  VALUES\n' + catalog.join(',\n') : '  SELECT NULL, NULL, NULL WHERE 0'}
)
SELECT demand.topic, guide.question, guide.source_url, requests, active_days, cache_hits, downvotes
FROM demand JOIN guide ON guide.topic = demand.topic
ORDER BY active_days DESC, requests DESC, demand.topic ASC;`;
}

async function knownTestReceipts(files) {
  const names = await readdir(results).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const paths = [
    ...names.filter((name) => name.endsWith('-live-verification.json'))
      .map((name) => fileURLToPath(new URL(name, results))),
    ...files.map((file) => resolve(file)),
  ];
  const receipts = [];
  for (const path of new Set(paths)) {
    const rows = JSON.parse(await readFile(path, 'utf8'));
    if (!Array.isArray(rows)) throw new Error('Expected a JSON array in ' + path);
    for (const row of rows) {
      receipts.push(typeof row === 'string' ? row : row?.receipt);
    }
  }
  return receipts;
}

const entry = process.argv[1] && await realpath(process.argv[1]).catch(() => undefined);
if (entry === fileURLToPath(import.meta.url)) {
  const receipts = await knownTestReceipts(process.argv.slice(2));
  console.log(faqReportSql(receipts));
}
