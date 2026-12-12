import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createTestHarness } from 'wrangler';
import type { ChatRequest, ReviewRequest } from '../pages/client/contracts.ts';
import { isRecord, isReply } from '../pages/client/model.ts';
import { readChat } from '../pages/client/stream.ts';
import references from '../sources/references.json' with { type: 'json' };
import guide from '../src/guide/answers.json' with { type: 'json' };

const edgeRevision = 'edge-eval';
const modelRevision = 'a'.repeat(64);

type AgentSettings = { modelUrl: string; modelName: string; revisionFile: string };
type SendOptions = Omit<ChatRequest, 'question'> & { stream?: boolean };

// Python publishes a loopback URL only after the agent passes its health check.
// Closing stdin also shuts it down if this harness exits unexpectedly.
async function startPythonAgent({ modelUrl, modelName, revisionFile }: AgentSettings) {
  const child = spawn('uv', ['run', '--directory', 'python', '--locked', 'python', '-m', 'veritas_tools.launch', 'cache'], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, OLLAMA_URL: modelUrl, OLLAMA_MODEL: modelName,
      VERITAS_REVISION_FILE: revisionFile, TYPESAFE_API_KEY: '' },
  });
  const output = createInterface({ input: child.stdout });
  const done = once(child, 'close');
  async function close() {
    child.stdin.end();
    await done;
  }
  try {
    const [url]: unknown[] = await Promise.race([
      once(output, 'line'),
      done.then(() => { throw Error('Cache agent exited before becoming ready.'); }),
    ]);
    assert.ok(typeof url === 'string' && /^http:\/\/127\.0\.0\.1:\d+$/.test(url), 'Invalid cache agent address.');
    return { url, close };
  } catch (error) {
    await close();
    throw error;
  } finally {
    output.close();
  }
}

function parseSource(value: unknown) {
  assert.ok(isRecord(value) && typeof value.key === 'string' && typeof value.kind === 'string');
  const { key, kind, title, publisher } = value;
  return { key, kind, title, publisher };
}

function parseCompletion(body: Buffer) {
  const input: unknown = JSON.parse(body.toString('utf8'));
  assert.ok(isRecord(input) && typeof input.model === 'string' && Array.isArray(input.messages));
  const user: unknown = input.messages.find((m: unknown) => isRecord(m) && m.role === 'user');
  assert.ok(isRecord(user) && typeof user.content === 'string');
  const prompt: unknown = JSON.parse(user.content);
  assert.ok(isRecord(prompt) && typeof prompt.question === 'string' && Array.isArray(prompt.sources));
  return {
    model: input.model, stream: input.stream === true,
    question: prompt.question, sources: prompt.sources.map(parseSource),
  };
}

function sourceFor(question: string, sources: ReturnType<typeof parseSource>[], useOtherReference: boolean) {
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

function createModelServer(ollamaModel?: string) {
  const modelCalls: string[] = [];
  let failNext = false;
  let otherReference = false;
  let fixtureError: unknown;
  async function proxyOllama(req: IncomingMessage, res: ServerResponse, body?: Buffer) {
    assert.ok(req.url);
    const upstream = await fetch(new URL(req.url, 'http://127.0.0.1:11434'), {
      method: req.method, headers: { 'content-type': 'application/json' }, body, redirect: 'error',
    });
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
    if (upstream.body) await pipeline(upstream.body, res);
    else res.end();
  }
  const server = createServer(async (req, res) => {
    try {
      assert.ok(req.url);
      const chunks: Buffer[] = [];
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
      const { stream, model, question, sources } = parseCompletion(body);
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
        const chunk = (delta: { role?: string; content?: string }, finishReason: 'stop' | null = null) => {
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

  return {
    server, modelCalls,
    citeOtherReferenceOnce() { otherReference = true; },
    failNextInference() { failNext = true; },
    checkForError() {
      if (fixtureError !== undefined) {
        const error = fixtureError;
        fixtureError = undefined;
        throw error;
      }
    },
  };
}

export async function openCacheRuntime({ ollamaModel }: { ollamaModel?: string } = {}) {
  const model = createModelServer(ollamaModel);
  const { server } = model;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let directory: string | undefined;
  let agent: Awaited<ReturnType<typeof startPythonAgent>> | undefined;
  let harness: ReturnType<typeof createTestHarness> | undefined;
  async function close() {
    try {
      await harness?.close();
    } finally {
      try {
        await agent?.close();
      } finally {
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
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
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    agent = await startPythonAgent({
      revisionFile,
      modelUrl: 'http://127.0.0.1:' + address.port, modelName: ollamaModel ?? 'cache-eval',
    });
    harness = createTestHarness({ workers: [{ config: {
      name: 'veritas-cache-eval',
      main: fileURLToPath(new URL('../src/worker.ts', import.meta.url)),
      compatibility_date: '2026-11-18',
      vars: { CF_VERSION_METADATA: { id: edgeRevision } },
      services: [{ binding: 'PYTHON_AGENT', service: 'veritas-python-eval' }],
      durable_objects: { bindings: [{ name: 'QUALITY', class_name: 'VeritasQuality' }] },
      migrations: [{ tag: 'v1', new_sqlite_classes: ['VeritasQuality'] }],
      ratelimits: [{ name: 'REQUEST_LIMIT', namespace_id: '4982', simple: { limit: 1000, period: 60 } }],
    } }, { config: {
      name: 'veritas-python-eval',
      main: fileURLToPath(new URL('./fixtures/python-binding.ts', import.meta.url)),
      compatibility_date: '2026-11-18',
      vars: { AGENT_ORIGIN: agent.url },
    } }] });
    await harness.listen();
    const worker = harness.getWorker('veritas-cache-eval');
    const sql = await worker.getDurableObjectStorage('QUALITY', { name: 'veritas' });
    return {
      close, modelCalls: model.modelCalls,
      async cacheMetrics() {
        const [totals] = await sql.exec(`
          SELECT SUM(hits) AS hits, SUM(misses) AS misses,
                 SUM(bypasses) AS bypasses, SUM(model_calls) AS model_calls
          FROM cache_metrics
        `);
        return totals;
      },
      expire: () => sql.exec('UPDATE answer_cache SET expires_at=0'),
      setStyle: (topic: string, style: ReviewRequest['style']) => sql.exec(
        'INSERT INTO policies(topic,style) VALUES(?,?) ON CONFLICT(topic) DO UPDATE SET style=excluded.style',
        topic, style,
      ),
      citeOtherReferenceOnce: model.citeOtherReferenceOnce,
      failNextInference: model.failNextInference,
      async send(question: string, { history = [], cache, stream = false }: SendOptions = {}) {
        const response = await worker.fetch('/api/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: stream ? 'application/x-ndjson' : 'application/json' },
          body: JSON.stringify({ question, history, cache } satisfies ChatRequest),
        });
        if (!response.ok) throw Error('Chat HTTP ' + response.status + ': ' + await response.text());
        const deltas: string[] = [];
        const reply: unknown = stream
          ? await readChat(response.body, (text) => deltas.push(text))
          : await response.json();
        assert.ok(isReply(reply) && 'cacheStatus' in reply);
        assert.ok(reply.cacheStatus === 'hit' || reply.cacheStatus === 'miss' || reply.cacheStatus === 'bypass');
        if (reply.cacheStatus === 'hit') {
          assert.deepEqual(await sql.exec('SELECT DISTINCT revision FROM answer_cache'), [
            { revision: edgeRevision + ':' + modelRevision },
          ]);
        }
        if (stream && reply.cacheStatus === 'hit') {
          assert.equal(deltas.join(''), reply.answer, 'streamed cache replay differs from final answer');
        }
        model.checkForError();
        return reply;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
