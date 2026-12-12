import type { VeritasQuality } from './quality-store.ts';
import type { ReviewRequest } from '../pages/client/contracts.ts';
import type { dailyChatPause } from './chat-availability.ts';

export interface Env {
  ASSETS: Fetcher;
  REQUEST_LIMIT: RateLimit;
  QUALITY: DurableObjectNamespace<VeritasQuality>;
  ENABLE_JEV_REVIEW: boolean;
  CF_VERSION_METADATA?: { id: string };
  PYTHON_AGENT?: Fetcher;
  PYTHON_AGENT_URL?: string;
  OLLAMA_MODEL?: string;
}

export type Style = ReviewRequest['style'];
export type Metric = 'hit' | 'miss' | 'bypass' | 'model_call';
export interface CallOptions {
  signal: AbortSignal;
  onText?: (text: string) => Promise<void>;
  onMetric?: (event: Metric) => void;
}

export interface Quote {
  quote: string;
  shortened?: boolean;
  section?: string;
}
export interface Citation extends Quote {
  sourceId: string;
  kind: string;
  publisher?: string;
  title?: string;
  url?: string;
  checkedOn?: string;
  additionalQuotes?: Quote[];
}
export interface Reply {
  mode: 'assistant' | 'sources' | 'insufficient' | 'scope';
  answer: string;
  citations: Citation[];
  availability?: ReturnType<typeof dailyChatPause>['availability'];
}

export type Answer = Reply & { cacheStatus: 'hit' | 'miss' | 'bypass' };
export type PublicReply = Answer & { receipt: string };
export type Policy = Record<string, Style>;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
