// The preview and cache evals run the same locked Python application.
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const project = fileURLToPath(new URL('../python', import.meta.url));
let interpreter;

export async function startPythonAgent({ modelUrl, modelName, revisionFile, reviewerKey, port = 0, verbose = false }) {
  interpreter ??= promisify(execFile)('uv', [
    'run', '--project', project, '--locked', 'python', '-c', 'import sys; print(sys.executable)',
  ]).then(({ stdout }) => stdout.trim());
  const child = spawn(await interpreter, [
    '-m', 'uvicorn', 'veritas_agent.server:app', '--host', '127.0.0.1', '--port', String(port),
    '--no-access-log', '--no-use-colors',
  ], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, OLLAMA_URL: modelUrl || '', OLLAMA_MODEL: modelName || '',
      TYPESAFE_API_KEY: reviewerKey ?? '',
      VERITAS_MODEL_PROVIDER: 'ollama', VERITAS_REVISION_FILE: revisionFile ?? '',
      VERITAS_DATA_ROOT: fileURLToPath(new URL('..', import.meta.url)),
      OPENAI_AGENTS_DISABLE_TRACING: '1', OPENAI_AGENTS_DONT_LOG_MODEL_DATA: '1' },
  });
  if (verbose) child.stderr.pipe(process.stderr);
  const lines = createInterface({ input: child.stderr });
  const done = once(child, 'close');
  async function close() {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 2000);
    try { await done; } finally { clearTimeout(force); }
  }

  let timer;
  try {
    const url = await Promise.race([
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(Error('Python agent startup timed out.')), 30000);
        lines.on('line', (line) => {
          const match = line.match(/Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/);
          if (match) resolve(match[1]);
        });
      }),
      done.then(([code, signal]) => { throw Error('Python agent exited during startup: ' + (signal ?? code)); }),
    ]);
    if ((await fetch(url + '/health', { signal: AbortSignal.timeout(2000) })).status !== 204)
      throw Error('Python agent failed its health check.');
    return { url, close, done };
  } catch (error) {
    await close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
