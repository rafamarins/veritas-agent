import { limits, type ChatRequest, type ChatTurn } from './contracts.ts';
import { isChat, isMessage, isRecord, type Chat, type Message } from './model.ts';
import { truncate } from './text.ts';

const key = 'veritas-agent.chats.v2';
const legacy = 'veritas-agent.chat.v1';
export const chatLimit = 30;
let memory: Chat[] = [];
let durable = true;

export function readHistory(): Chat[] {
  if (!durable) return memory;
  try {
    const stored = localStorage.getItem(key);
    if (stored) {
      const chats: unknown = JSON.parse(stored);
      return Array.isArray(chats) ? chats.filter(isChat) : [];
    }
    const old: unknown = JSON.parse(localStorage.getItem(legacy) || 'null');
    if (!isRecord(old) || !Array.isArray(old.messages)) return [];
    const messages = old.messages.filter(isMessage);
    if (!messages.length) return [];
    return [
      {
        id: 'previous',
        title: messages[0].question,
        messages: messages.slice(-30),
      },
    ];
  } catch {
    durable = false;
    return memory;
  }
}

export async function updateHistory(edit: (chats: Chat[]) => Chat[] | null) {
  const write = () => {
    const next = edit(readHistory());
    if (!next) return false;
    if (durable) {
      try {
        localStorage.setItem(key, JSON.stringify(next));
        localStorage.removeItem(legacy);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'QuotaExceededError' && localStorage.length) {
          throw Error(
            'This device is out of storage. Clear a saved chat and try again.',
          );
        }
        durable = false;
      }
    }
    memory = next;
    return true;
  };
  return navigator.locks ? navigator.locks.request(key, write) : write();
}

export function savedToDevice() {
  return durable;
}
export function onHistoryChange(callback: () => void) {
  window.addEventListener('storage', (event) => {
    if (event.key === key || event.key === legacy || event.key === null)
      callback();
  });
}
export function earlierTurns(messages: Message[], question: string): ChatTurn[] {
  const terms = new Set(question.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []);
  const extra = messages
    .slice(0, -limits.recentTurns)
    .map((m) => ({
      m,
      score: [...terms].filter((t) => m.question.toLowerCase().includes(t))
        .length,
    }))
    .filter((r) => r.score)
    .sort((a, b) => b.score - a.score)
    .slice(0, limits.history - limits.recentTurns)
    .map((r) => r.m);
  return [...extra, ...messages.slice(-limits.recentTurns)].map((m) => ({
    id: m.id,
    question: truncate(m.question, limits.previousQuestion),
    answer: truncate(m.answer, limits.previousAnswer),
    sourceIds: m.citations
      .map((c) => c.sourceId)
      .filter(Boolean)
      .slice(0, limits.citations),
  }));
}

// Count the wire representation, including JSON escapes and multibyte text.
export function chatPayload(messages: Message[], question: string, cache?: ChatRequest['cache']): ChatRequest {
  const history = earlierTurns(messages, question);
  const payload = { question, history, cache };
  const encoder = new TextEncoder();
  while (encoder.encode(JSON.stringify(payload)).byteLength > limits.bodyBytes) {
    if (!history.length) throw Error('Your question is too large to send.');
    history.shift();
  }
  return payload;
}
