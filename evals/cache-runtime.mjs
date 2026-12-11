import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createTestHarness } from 'wrangler';
import { readChat } from '../pages/public/stream.js';
import references from '../sources/references.json' with { type: 'json' };
import guide from '../src/guide/answers.json' with { type: 'json' };
import { startPythonAgent } from '../scripts/python-sidecar.mjs';

const edgeRevision = 'edge-eval';
const modelRevision = 'a'.repeat(64);

function sourceFor(question, sources, useOtherReference) {
  const entry = guide.find((item) => item.question === question ||
    Object.values(item.translations).some((translation) => translation.question === question));
  if (!entry) return sources.find((source) => source.kind === 'reference') ?? sources[0];
  const candidates = references.filter((ref) => ref.url === entry.url);
  const offered = sources.find((source) => {
    if (source.kind !== 'reference') return false;
    const isPrimary = candidates.some((ref) => ref.title === source.title && ref.publisher === source.publisher);
    return useOtherReference ? !isPrimary : isPrimary;
  });
  if (!offered) throw Error('Requested reference missing from model evidence for ' + entry.id);
  return offered;
}

export async function openCacheRuntime({ ollamaModel } = {}) {
  const modelCalls = [];
  let failNext = false;
  let otherReference = false;
  let fixtureError;
  async function proxyOllama(req, res, body) {
    const upstream = await fetch(new URL(req.url, 'http://127.0.0.1:11434'), {
      method: req.method, headers: { 'content-type': 'application/json' }, body, redirect: 'error',
    });
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
    await pipeline(upstream.body, res);
  }
  const server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      if (['/api/show', '/api/tags', '/api/create'].includes(req.url)) {
        if (ollamaModel) {
          await proxyOllama(req, res, req.method === 'GET' ? undefined : body);
        } else if (req.url === '/api/show') {
          res.writeHead(200).end(JSON.stringify({ parameters: 'num_ctx 16384' }));
        } else {
          res.writeHead(404).end();
        }
        return;
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(404).end();
        return;
      }
      const { messages, stream, model } = JSON.parse(body);
      const { question, sources } = JSON.parse(messages.find((m) => m.role === 'user').content);
      modelCalls.push(question);
      if (failNext) {
        failNext = false;
        res.writeHead(503).end();
        return;
      }
      if (ollamaModel) {
        await proxyOllama(req, res, body);
        return;
      }
      const source = sourceFor(question, sources, otherReference);
      otherReference = false;
      const keys = source ? [source.key] : [];
      const answer = 'Public guide response ' + modelCalls.length + '.';
      const completion = { id: 'chatcmpl-eval-' + modelCalls.length, model,
        created: Math.floor(Date.now() / 1000) };
      if (stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const chunk = (delta, finishReason = null) => {
          const event = { ...completion, object: 'chat.completion.chunk',
            choices: [{ index: 0, delta, finish_reason: finishReason }] };
          res.write('data: ' + JSON.stringify(event) + '\n\n');
        };
        chunk({ role: 'assistant', content: JSON.stringify(keys) + '\n' });
        chunk({ content: answer });
        chunk({}, 'stop');
        res.end('data: [DONE]\n\n');
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ...completion, object: 'chat.completion', choices: [{
          index: 0, finish_reason: 'stop', message: { role: 'assistant',
            content: JSON.stringify({ answer, sources: keys }) },
        }] }));
      }
    } catch (error) {
      fixtureError = error;
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  let directory;
  let agent;
  let harness;
  async function close() {
    try {
      await harness?.close();
    } finally {
      try {
        await agent?.close();
      } finally {
        await new Promise((resolve) => {
          server.close(resolve);
          server.closeAllConnections();
        });
        if (directory) await rm(directory, { recursive: true, force: true });
      }
    }
  }
  try {
    directory = await mkdtemp(join(tmpdir(), 'veritas-cache-eval-'));
    const revisionFile = join(directory, 'revision');
    await writeFile(revisionFile, modelRevision + '\n');
    agent = await startPythonAgent({
      revisionFile,
      modelUrl: 'http://127.0.0.1:' + server.address().port, modelName: ollamaModel ?? 'cache-eval',
    });
    harness = createTestHarness({ workers: [{ config: {
      name: 'veritas-cache-eval',
      main: fileURLToPath(new URL('../src/worker.js', import.meta.url)),
      compatibility_date: '2026-11-18',
      vars: { CF_VERSION_METADATA: { id: edgeRevision } },
      services: [{ binding: 'PYTHON_AGENT', service: 'veritas-python-eval' }],
      durable_objects: { bindings: [{ name: 'QUALITY', class_name: 'VeritasQuality' }] },
      migrations: [{ tag: 'v1', new_sqlite_classes: ['VeritasQuality'] }],
      ratelimits: [{ name: 'REQUEST_LIMIT', namespace_id: '4982', simple: { limit: 1000, period: 60 } }],
    } }, { config: {
      name: 'veritas-python-eval',
      main: fileURLToPath(new URL('./fixtures/python-binding.js', import.meta.url)),
      compatibility_date: '2026-11-18',
      vars: { AGENT_ORIGIN: agent.url },
    } }] });
    await harness.listen();
    const worker = harness.getWorker('veritas-cache-eval');
    const sql = await worker.getDurableObjectStorage('QUALITY', { name: 'veritas' });
    return {
      close, modelCalls,
      async cacheMetrics() {
        const [totals] = await sql.exec(`
          SELECT SUM(hits) AS hits, SUM(misses) AS misses,
                 SUM(bypasses) AS bypasses, SUM(model_calls) AS model_calls
          FROM cache_metrics
        `);
        return totals;
      },
      expire: () => sql.exec('UPDATE answer_cache SET expires_at=0'),
      setStyle: (topic, style) => sql.exec(
        'INSERT INTO policies(topic,style) VALUES(?,?) ON CONFLICT(topic) DO UPDATE SET style=excluded.style',
        topic, style,
      ),
      citeOtherReferenceOnce() { otherReference = true; },
      failNextInference() { failNext = true; },
      async send(question, { history = [], cache, stream = false } = {}) {
        const response = await worker.fetch('/api/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: stream ? 'application/x-ndjson' : 'application/json' },
          body: JSON.stringify({ question, history, cache }),
        });
        if (!response.ok) throw Error('Chat HTTP ' + response.status + ': ' + await response.text());
        const deltas = [];
        const reply = stream ? await readChat(response.body, (text) => deltas.push(text)) : await response.json();
        if (reply.cacheStatus === 'hit') {
          assert.deepEqual(await sql.exec('SELECT DISTINCT revision FROM answer_cache'), [
            { revision: edgeRevision + ':' + modelRevision },
          ]);
        }
        if (stream && reply.cacheStatus === 'hit') {
          assert.equal(deltas.join(''), reply.answer, 'streamed cache replay differs from final answer');
        }
        if (fixtureError) {
          const error = fixtureError;
          fixtureError = undefined;
          throw error;
        }
        return reply;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
