import { lines } from './lines.ts';
import { isRecord, isReply } from './model.ts';

export async function readChat(body: ReadableStream<Uint8Array> | null, onText?: (text: string) => void) {
  for await (const line of lines(body)) {
    const event: unknown = JSON.parse(line);
    if (isRecord(event)) {
      if (event.type === 'delta' && typeof event.text === 'string') {
        onText?.(event.text);
        continue;
      }
      if (event.type === 'done' && isReply(event.reply)) return event.reply;
      if (typeof event.error === 'string' && event.error) throw Error(event.error);
    }
    throw Error('Could not read this reply. Try again.');
  }
  throw Error('The reply was interrupted. Send your question again.');
}
