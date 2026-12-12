import { votes, type FeedbackRequest } from './contracts.ts';

export type Vote = FeedbackRequest['vote'];
export type Availability = { reopensAt: string };
type Passage = { quote?: string; section?: string; shortened?: boolean };
export type Citation = Passage & {
  sourceId: string;
  title?: string;
  publisher?: string;
  kind?: string;
  url?: string;
  checkedOn?: string;
  additionalQuotes?: Passage[];
};

export interface Message {
  id: string;
  question: string;
  answer: string;
  citations: Citation[];
  mode?: string;
  receipt?: string;
  vote?: Vote;
}

export type Chat = { id: string; title: string; messages: Message[]; propertyChat?: boolean };
type Reply = Pick<Message, 'mode' | 'answer' | 'citations'> & {
  receipt: string;
  availability?: Availability;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isAvailability(value: unknown): value is Availability {
  return isRecord(value) && typeof value.reopensAt === 'string';
}

function isPassage(value: unknown): value is Passage & Record<string, unknown> {
  return isRecord(value) &&
    (value.quote === undefined || typeof value.quote === 'string') &&
    (value.section === undefined || typeof value.section === 'string') &&
    (value.shortened === undefined || typeof value.shortened === 'boolean');
}

function isCitation(value: unknown): value is Citation {
  if (!isRecord(value) || !isPassage(value) || typeof value.sourceId !== 'string') return false;
  return ['title', 'publisher', 'kind', 'url', 'checkedOn'].every(
    (key) => value[key] === undefined || typeof value[key] === 'string',
  ) && (value.additionalQuotes === undefined ||
        (Array.isArray(value.additionalQuotes) && value.additionalQuotes.every(isPassage)));
}

function hasAnswer(value: Record<string, unknown>) {
  return typeof value.answer === 'string' && Array.isArray(value.citations) &&
    value.citations.every(isCitation) && (value.mode === undefined || typeof value.mode === 'string');
}

export function isReply(value: unknown): value is Reply {
  return isRecord(value) && hasAnswer(value) && Boolean(value.answer) &&
    typeof value.receipt === 'string' && value.receipt.length > 0 &&
    (value.availability === undefined || isAvailability(value.availability));
}

export function isMessage(value: unknown): value is Message {
  return isRecord(value) && hasAnswer(value) && typeof value.id === 'string' &&
    typeof value.question === 'string' &&
    (value.receipt === undefined || typeof value.receipt === 'string') &&
    (value.vote === undefined || votes.some(vote => vote === value.vote));
}

export function isChat(value: unknown): value is Chat {
  return isRecord(value) && typeof value.id === 'string' && typeof value.title === 'string' &&
    Array.isArray(value.messages) && value.messages.every(isMessage);
}
