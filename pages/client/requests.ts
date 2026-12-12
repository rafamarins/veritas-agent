import type { ChatRequest, FeedbackRequest } from './contracts.ts';
import { isRecord, isAvailability, type Availability } from './model.ts';
import { readChat } from './stream.ts';

export class ChatPaused extends Error {
  readonly availability: Availability;
  constructor(message: string, availability: Availability) {
    super(message);
    this.availability = availability;
  }
}

async function post(path: string, data: ChatRequest | FeedbackRequest, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: 'POST',
    signal,
    credentials: 'omit',
    headers: {
      'content-type': 'application/json',
      accept: path === './api/chat' ? 'application/x-ndjson' : 'application/json',
    },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const problem: unknown = await response.json();
    if (isRecord(problem) && typeof problem.error === 'string') {
      if (response.status === 429 && isAvailability(problem.availability))
        throw new ChatPaused(problem.error, problem.availability);
      throw Error(problem.error);
    }
    throw Error('Unable to finish this request.');
  }
  return response;
}

export async function ask(data: ChatRequest, onText: (text: string) => void, signal: AbortSignal) {
  const response = await post('./api/chat', data, signal);
  return readChat(response.body, onText);
}

export async function sendVote(data: FeedbackRequest) {
  const response = await post('./api/feedback', data);
  await response.json();
}
