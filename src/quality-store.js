import { DurableObject } from 'cloudflare:workers';
import guideAnswers from './guide/answers.json' with { type: 'json' };
import references from '../sources/references.json' with { type: 'json' };
import snapshot from './guide/reference-index.json' with { type: 'json' };

const guideTopics = new Set(guideAnswers.map(({ id }) => id));
const utcDay = () => new Date().toISOString().slice(0, 10);
const maxChatRequests = 200;
const cacheLifetimeMs = 24 * 60 * 60 * 1000;
const reviewSeeds = ['inspect-1', 'budget-2', 'deposit-1', 'decide-6'];

// Reconstruct only public citation fields from this deployment's source index.
function publicCitation(citation) {
  if (citation?.kind !== 'reference') return null;
  const ref = references.find((r) => r.id === citation.sourceId);
  const record = snapshot.records.find((r) => r.id === citation.sourceId);
  if (!ref || !record || ref.url !== citation.url || record.url !== citation.url ||
      ref.publisher !== citation.publisher || ref.title !== citation.title) return null;

  const additional = citation.additionalQuotes ?? [];
  if (!Array.isArray(additional)) return null;
  const quotes = [];
  for (const passage of [citation, ...additional]) {
    if (typeof passage?.quote !== 'string' || !passage.quote.trim()) return null;
    const { quote, section, shortened } = passage;
    const verified = record.passages.some((p) =>
      (p.checkedOn ?? record.checkedOn) === citation.checkedOn &&
      p.heading === section && p.text.includes(quote),
    );
    if (!verified) return null;
    quotes.push({ quote, section, shortened: shortened === true });
  }
  return {
    sourceId: ref.id, kind: 'reference', title: ref.title, publisher: ref.publisher,
    url: ref.url, checkedOn: citation.checkedOn, ...quotes[0],
    ...(quotes.length > 1 && { additionalQuotes: quotes.slice(1) }),
  };
}

export class VeritasQuality extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS answer_cache (key TEXT PRIMARY KEY, revision TEXT NOT NULL, expires_at INTEGER NOT NULL, reply TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cache_metrics (
        day TEXT PRIMARY KEY, hits INTEGER NOT NULL, misses INTEGER NOT NULL,
        bypasses INTEGER NOT NULL, model_calls INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS budget (day TEXT PRIMARY KEY, used INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS replies (id TEXT PRIMARY KEY, day TEXT NOT NULL, topic TEXT, mode TEXT NOT NULL, vote INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS replies_day_topic ON replies(day,topic);
      CREATE TABLE IF NOT EXISTS policies (topic TEXT PRIMARY KEY, style TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reviews (day TEXT PRIMARY KEY, id TEXT NOT NULL, started INTEGER NOT NULL, status TEXT NOT NULL, results TEXT NOT NULL);
    `);
  }
  style(topic) {
    return (
      this.sql
        .exec('SELECT style FROM policies WHERE topic=?', topic)
        .toArray()[0]?.style ?? 'standard'
    );
  }
  reserve(topic, includePolicies = false) {
    const allowed =
      this.sql
        .exec(
          'INSERT INTO budget VALUES(?,1) ON CONFLICT(day) DO UPDATE SET used=used+1 WHERE used<? RETURNING used',
          utcDay(),
          maxChatRequests,
        )
        .toArray().length > 0;
    if (allowed && includePolicies) {
      const rows = this.sql.exec('SELECT topic, style FROM policies').toArray();
      return { allowed, policies: Object.fromEntries(rows.map((row) => [row.topic, row.style])) };
    }
    return { allowed, style: this.style(topic ?? '') };
  }
  countCacheEvent(day, event) {
    this.sql.exec(
      `INSERT INTO cache_metrics (day,hits,misses,bypasses,model_calls)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET hits=hits+excluded.hits, misses=misses+excluded.misses,
         bypasses=bypasses+excluded.bypasses, model_calls=model_calls+excluded.model_calls`,
      day, Number(event === 'hit'), Number(event === 'miss'),
      Number(event === 'bypass'), Number(event === 'model_call'),
    );
  }
  readCachedAnswer(key, revision) {
    const row = this.sql.exec(
      'SELECT reply FROM answer_cache WHERE key=? AND revision=? AND expires_at>?',
      key, revision, Date.now(),
    ).toArray()[0];
    return row ? JSON.parse(row.reply) : null;
  }
  writeCachedAnswer(key, revision, reply) {
    if (reply?.mode !== 'assistant' || typeof reply.answer !== 'string' || !reply.answer.trim() ||
        !Array.isArray(reply.citations) || !reply.citations.length || reply.citations.length > 3) return false;
    const citations = reply.citations.map(publicCitation);
    if (citations.includes(null)) return false;
    this.sql.exec(
      `INSERT INTO answer_cache (key,revision,expires_at,reply) VALUES(?,?,?,?)
       ON CONFLICT(key) DO UPDATE SET revision=excluded.revision, expires_at=excluded.expires_at, reply=excluded.reply`,
      key, revision, Date.now() + cacheLifetimeMs,
      JSON.stringify({ answer: reply.answer, citations, mode: 'assistant' }),
    );
    return true;
  }
  record(topic, mode) {
    const id = crypto.randomUUID();
    this.sql.exec(
      'INSERT INTO replies (id,day,topic,mode) VALUES(?,?,?,?)',
      id,
      utcDay(),
      guideTopics.has(topic) ? topic : null,
      mode,
    );
    return id;
  }
  vote(id, value) {
    if (![-1, 0, 1].includes(value)) return false;
    return (
      this.sql
        .exec(
          "UPDATE replies SET vote=? WHERE id=? AND day>=date(?, '-30 days') RETURNING id",
          value,
          id,
          utcDay(),
        )
        .toArray().length > 0
    );
  }
  pruneExpired(day) {
    this.sql.exec('DELETE FROM answer_cache WHERE expires_at<=?', Date.now());
    for (const table of ['replies', 'budget', 'reviews', 'cache_metrics'])
      this.sql.exec(
        'DELETE FROM ' + table + " WHERE day < date(?, '-30 days')",
        day,
      );
  }
  beginReview(day) {
    const current = this.sql
      .exec('SELECT status,started FROM reviews WHERE day=?', day)
      .toArray()[0];
    if (current?.status === 'complete') return null;
    if (current?.status === 'running' && Date.now() - current.started < 900000)
      return { running: true };
    const id = crypto.randomUUID();
    this.sql.exec(
      "INSERT INTO reviews VALUES(?,?,?,'running','[]') ON CONFLICT(day) DO UPDATE SET id=excluded.id, started=excluded.started, status='running', results='[]'",
      day,
      id,
      Date.now(),
    );
    const rows = this.sql
      .exec(
        `
      SELECT topic, SUM(CASE WHEN vote=-1 THEN 2 ELSE 0 END + CASE WHEN mode NOT IN ('assistant','cached') THEN 1 ELSE 0 END) AS trouble
      FROM replies WHERE topic IS NOT NULL AND day BETWEEN date(?, '-7 days') AND ? GROUP BY topic
      HAVING trouble > 0 ORDER BY trouble DESC, topic LIMIT 2`,
        day,
        day,
      )
      .toArray();
    const seed =
      reviewSeeds[
        Math.floor(Date.parse(day + 'T00:00:00Z') / 86400000) %
          reviewSeeds.length
      ];
    const topics = [...new Set([...rows.map((r) => r.topic), seed])]
      .filter((t) => guideTopics.has(t))
      .slice(0, 2);
    return {
      id,
      topics: topics.map((topic) => ({ topic, style: this.style(topic) })),
    };
  }
  completeReview(day, id, results, status) {
    return this.ctx.storage.transactionSync(() => {
      const changed = this.sql
        .exec(
          "UPDATE reviews SET status=?, results=? WHERE day=? AND id=? AND status='running' RETURNING id",
          status,
          JSON.stringify(results),
          day,
          id,
        )
        .toArray().length;
      if (!changed) return false;
      for (const r of results)
        if (r.decision === 'promote') {
          this.sql.exec(
            'INSERT INTO policies VALUES(?,?) ON CONFLICT(topic) DO UPDATE SET style=excluded.style',
            r.topic,
            r.alternate.style,
          );
        }
      return true;
    });
  }
}
