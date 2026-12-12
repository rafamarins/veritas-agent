// Test doubles implement just the bindings touched by each scenario. Keep the
// Cloudflare RPC and execution context adapters at this one test boundary.
import { handleRequest as request } from '../src/http.ts';
import { runDailyMaintenance as maintenance } from '../src/review.ts';
import type { Env } from '../src/types.ts';

export type AgentInit = {
  redirect: string;
  method: string;
  headers: Record<string, string>;
  body: string;
};

interface TestBindings {
  QUALITY: { getByName(name: string): object };
  PYTHON_AGENT?: { fetch(url: string, init: AgentInit): Response | Promise<Response> };
  REQUEST_LIMIT?: { limit(): { success: boolean } | Promise<{ success: boolean }> };
  CF_VERSION_METADATA?: { id: string };
  ENABLE_JEV_REVIEW?: unknown;
}

function bindings(env: TestBindings): Env {
  return env as unknown as Env;
}

export type TestContext = Pick<ExecutionContext, 'waitUntil'>;
export function handleRequest(input: Request, env: TestBindings, ctx?: TestContext) {
  return request(input, bindings(env), ctx as ExecutionContext | undefined);
}
export function runDailyMaintenance(env: TestBindings, day: string) {
  return maintenance(bindings(env), day);
}

export function required<T>(value: T | null | undefined): T {
  if (value == null) throw Error('Missing test fixture');
  return value;
}
