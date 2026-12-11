// Wrangler expects an account-specific VPC service ID in its config file.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const [command, ...args] = process.argv.slice(2);
if (!['dev', 'deploy'].includes(command)) throw Error('Use dev or deploy.');
const serviceId = process.env.VERITAS_VPC_SERVICE_ID?.trim();
if (!serviceId || serviceId.includes('$')) throw Error('Set VERITAS_VPC_SERVICE_ID to the registered VPC service ID.');
const directory = new URL('../worker/', import.meta.url);
const config = JSON.parse(await readFile(new URL('wrangler.jsonc', directory), 'utf8'));
const binding = config.vpc_services.find((item) => item.binding === 'PYTHON_AGENT');
binding.service_id = serviceId;
if (command === 'dev') binding.remote = true;
// Keep the rendered config beside the template so relative asset and entrypoint paths resolve.
const rendered = new URL('.deploy-' + randomUUID() + '.jsonc', directory);
try {
  await writeFile(rendered, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
  const cli = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
  const child = spawn(process.execPath, [cli, command, '--config', fileURLToPath(rendered), ...args],
    { cwd: directory, stdio: 'inherit' });
  const interrupt = () => child.kill('SIGINT');
  const terminate = () => child.kill('SIGTERM');
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', terminate);
  try {
    const [code, signal] = await once(child, 'close');
    process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', terminate);
  }
} finally {
  await rm(rendered, { force: true });
}
