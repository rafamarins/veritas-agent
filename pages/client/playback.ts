import { assetsPrepared } from './speech-assets.ts';
import { truncate } from './text.ts';

const locale = navigator.language || document.documentElement.lang;
let kokoroReady: Promise<boolean> | undefined;
let kokoroModule: typeof import('./kokoro.ts') | undefined;
let player: AudioContext | undefined;

export function releasePlayer() {
  kokoroModule?.releaseKokoro();
}

function chunks(text: string) {
  // Short segments also let the listener interrupt a long answer between sentences.
  const sentences = new Intl.Segmenter(locale, {
    granularity: 'sentence',
  }).segment(text);
  const parts = [];
  for (const { segment } of sentences) {
    let rest = segment.trim();
    while (rest.length > 180) {
      const space = rest.lastIndexOf(' ', 180);
      const end = space > 0 ? space : 180;
      const chunk = truncate(rest, end);
      parts.push(chunk);
      rest = rest.slice(chunk.length).trimStart();
    }
    if (rest) parts.push(rest);
  }
  return parts;
}
function deviceVoice() {
  const voices =
    window.speechSynthesis?.getVoices().filter((voice) => voice.localService) ||
    [];
  const requested = locale.toLowerCase();
  return (
    voices.find((voice) => voice.lang.toLowerCase() === requested) ||
    voices.find(
      (voice) =>
        voice.lang.split(/[-_]/)[0].toLowerCase() === requested.split('-')[0],
    )
  );
}
async function waitForDeviceVoice(signal: AbortSignal) {
  const synth = window.speechSynthesis;
  const found = deviceVoice();
  if (found || !synth || synth.getVoices().length) return found;
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      synth.removeEventListener('voiceschanged', finish);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, 2000);
    synth.addEventListener('voiceschanged', finish);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted || synth.getVoices().length) finish();
  });
  signal.throwIfAborted();
  return deviceVoice();
}
function say(text: string, voice: SpeechSynthesisVoice, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    const cancel = () => {
      speechSynthesis.cancel();
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    utterance.onend = () => {
      signal.removeEventListener('abort', cancel);
      resolve();
    };
    utterance.onerror = () => {
      signal.removeEventListener('abort', cancel);
      reject(Error('Your device could not play this reply.'));
    };
    speechSynthesis.speak(utterance);
  });
}
// Unlock playback inside the user's click. Kokoro may take several seconds to load.
function activatePlayer() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context)
    return Promise.reject(Error('This browser cannot play the Kokoro voice.'));
  player ??= new Context();
  return player.resume();
}
async function playAudio(blob: Blob, signal: AbortSignal) {
  if (!player) throw Error('This browser cannot play the Kokoro voice.');
  const samples = await player.decodeAudioData(await blob.arrayBuffer());
  signal.throwIfAborted();
  const source = player.createBufferSource();
  source.buffer = samples;
  source.connect(player.destination);
  return new Promise<void>((resolve, reject) => {
    const cancel = () => {
      source.onended = null;
      source.stop();
      source.disconnect();
      reject(signal.reason);
    };
    signal.addEventListener('abort', cancel, { once: true });
    source.onended = () => {
      signal.removeEventListener('abort', cancel);
      source.disconnect();
      resolve();
    };
    source.start();
  });
}
export async function play(text: string, signal: AbortSignal, status: HTMLElement) {
  // A browser may publish its device voices after this click. Unlock the
  // English fallback here while the user gesture is still active.
  const fallback =
    !deviceVoice() && /^en\b/i.test(locale)
      ? activatePlayer().then(
          () => true,
          () => false,
        )
      : null;
  const voice = await waitForDeviceVoice(signal);
  if (!voice) {
    if (!fallback)
      throw Error('No installed voice matches your browser language.');
    kokoroReady ??= assetsPrepared('./voice-assets/ready.json');
    if (!(await fallback) || !(await kokoroReady))
      throw Error('No voice is available to read this reply.');
    signal.throwIfAborted();
    status.textContent = 'Loading the English voice…';
    kokoroModule ??= await import('./kokoro.ts');
  }
  for (const part of chunks(text)) {
    signal.throwIfAborted();
    if (!voice) {
      if (!kokoroModule) throw Error('No voice is available to read this reply.');
      const audio = await kokoroModule.synthesizeKokoro(part, { signal });
      signal.throwIfAborted();
      status.textContent = '';
      await playAudio(audio, signal);
    } else {
      await say(part, voice, signal);
    }
  }
}
