// Run the Python agent and the existing Pages + Worker preview as one local app.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { startPythonAgent } from './python-sidecar.mjs';

const local = await readFile('worker/.dev.vars', 'utf8').then(parseEnv).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
  return {};
});
const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
process.once('SIGTERM', () => controller.abort());
const agent = await startPythonAgent({
  modelUrl: local.OLLAMA_URL ?? process.env.OLLAMA_URL,
  modelName: local.OLLAMA_MODEL ?? process.env.OLLAMA_MODEL,
  reviewerKey: local.TYPESAFE_API_KEY ?? process.env.TYPESAFE_API_KEY,
  port: 8795, verbose: true,
});
let preview;
try {
  if (!controller.signal.aborted) {
    preview = spawn(process.execPath, ['../node_modules/wrangler/bin/wrangler.js',
      'pages', 'dev', '-c', 'wrangler.jsonc', '-c', '../worker/wrangler.local.jsonc',
      '--ip', '127.0.0.1', '--port', '8794', ...process.argv.slice(2)], { cwd: 'pages', stdio: 'inherit' });
    const [code] = await Promise.race([
      once(preview, 'exit'), agent.done,
      once(controller.signal, 'abort').then(() => [0]),
    ]);
    process.exitCode = code ?? 1;
  }
} finally {
  preview?.kill('SIGTERM');
  await agent.close();
}
