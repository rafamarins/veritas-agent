import { trimQuestion } from '../pages/client/text.ts';
import {
  cacheModes, fields, limits, votes, sourceKey, turnId,
  type ChatRequest, type ChatTurn, type FeedbackRequest, type PreviousTurn,
} from '../pages/client/contracts.ts';
import { isObject } from './types.ts';

export function problem(error: string, status: number, headers: Record<string, string> = {}) {
  return Response.json({ error }, {
    status,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
    throw problem('Send a JSON message.', 415);
  if (Number(request.headers.get('content-length')) > limits.bodyBytes)
    throw problem('Message too large.', 413);
  const reader = request.body?.getReader();
  if (!reader) throw problem('Empty message.', 400);
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
  let size = 0, text = '';
  let input: unknown;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limits.bodyBytes) {
        await reader.cancel();
        throw problem('Message too large.', 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    input = JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof Response) throw error;
    throw problem('Invalid JSON.', 400);
  } finally {
    reader.releaseLock();
  }
  if (!isObject(input)) throw problem('Expected a message.', 400);
  return input;
}

function validText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && value.isWellFormed();
}

function onlyKeys(input: Record<string, unknown>, allowed: readonly string[]) {
  return Object.keys(input).every(key => allowed.includes(key));
}

function parseTurn(turn: unknown): ChatTurn {
  if (!isObject(turn) || !onlyKeys(turn, fields.ChatTurn) || typeof turn.id !== 'string' || !turnId.test(turn.id) ||
      !validText(turn.question, limits.previousQuestion) ||
      !validText(turn.answer, limits.previousAnswer) ||
      !Array.isArray(turn.sourceIds) || turn.sourceIds.length > limits.citations ||
      !turn.sourceIds.every((id: unknown) => validText(id, limits.sourceId) && sourceKey.test(id)))
    throw problem('Invalid previous message.', 400);
  return { id: turn.id, question: turn.question, answer: turn.answer, sourceIds: turn.sourceIds };
}

export function parseChat(input: Record<string, unknown>): Required<ChatRequest> {
  if (!onlyKeys(input, fields.ChatRequest)) throw problem('Unexpected chat field.', 400);
  const { history = [], cache = 'default' } = input;
  const question = typeof input.question === 'string' ? trimQuestion(input.question) : '';
  if (!question || !validText(question, limits.question))
    throw problem(`Enter a question of up to ${limits.question.toLocaleString('en-NZ')} characters.`, 400);
  if (!Array.isArray(history) || history.length > limits.history)
    throw problem('Too many previous messages.', 400);
  const mode = cacheModes.find(value => value === cache);
  if (!mode) throw problem('Invalid cache option.', 400);
  return { question, history: history.map(parseTurn), cache: mode };
}

export function previousTurn({ id, question, answer, sourceIds }: ChatTurn): PreviousTurn {
  return { id, question, answer, citations: sourceIds.map(sourceId => ({ sourceId })) };
}

export function parseFeedback(input: Record<string, unknown>): FeedbackRequest {
  const { receipt } = input;
  const vote = votes.find(value => value === input.vote);
  if (!onlyKeys(input, fields.FeedbackRequest) ||
      typeof receipt !== 'string' || !turnId.test(receipt) || vote === undefined) throw problem('Invalid vote.', 400);
  return { receipt, vote };
}
