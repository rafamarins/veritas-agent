import { limits } from './contracts.ts';

// A network chunk can split a UTF-8 character or contain several records.
export async function* lines(body: ReadableStream<Uint8Array> | null, signal?: AbortSignal) {
  if (!body) throw Error('The reply was interrupted. Send your question again.');
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
  const cancel = () => reader.cancel().catch(() => {});
  signal?.addEventListener('abort', cancel, { once: true });
  let rest = '';
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      rest += decoder.decode(value, { stream: !done });
      let end;
      while ((end = rest.indexOf('\n')) !== -1) {
        if (end > limits.streamRecord) throw Error('Stream record is too large.');
        const line = rest.slice(0, end).trimEnd();
        rest = rest.slice(end + 1);
        if (line) yield line;
      }
      if (rest.length > limits.streamRecord) throw Error('Stream record is too large.');
      if (done) {
        if (rest.trimEnd()) yield rest.trimEnd();
        return;
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    await cancel();
    reader.releaseLock();
  }
}
