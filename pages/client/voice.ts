import { $ } from './dom.ts';
import { play, releasePlayer } from './playback.ts';
import { assetsPrepared } from './speech-assets.ts';
import { truncate } from './text.ts';
import { beginDictation, type DictationOptions } from './transcribe.ts';

const dictate = $('#dictate', HTMLButtonElement);
const question = $('#question', HTMLTextAreaElement);
const status = $('#voice-status');
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
type Capture = { controller: AbortController; listening: boolean; stop?: () => void };
let provider: 'whisper' | 'browser' | 'unavailable' | undefined;
let capture: Capture | null = null;
let playback: { receipt: string; controller: AbortController } | null = null;

function updateListenButton(button: HTMLButtonElement) {
  const reading = button.dataset.receipt === playback?.receipt;
  button.textContent = reading ? 'Stop reading' : 'Read aloud';
  button.setAttribute('aria-pressed', String(reading));
}
function updatePlayback() {
  for (const button of document.querySelectorAll<HTMLButtonElement>('.listen'))
    updateListenButton(button);
}
function stopReading() {
  playback?.controller.abort();
  playback = null;
  updatePlayback();
}
export function stopVoice() {
  stopReading();
  capture?.controller.abort();
  capture = null;
  syncComposerActions();
  status.textContent = '';
}
export function syncComposerActions() {
  const busy = question.readOnly || Boolean(capture);
  $('#send', HTMLButtonElement).disabled = busy;
  for (const button of document.querySelectorAll<HTMLButtonElement>('.starter, .property-option'))
    button.disabled = busy;
  dictate.disabled = !provider || question.readOnly;
  const listening = capture?.listening === true;
  const label = listening
    ? 'Finish dictation'
    : capture
      ? 'Cancel dictation'
      : 'Dictate message';
  dictate.title = label;
  dictate.setAttribute('aria-label', label);
  dictate.toggleAttribute('data-active', Boolean(capture));
}
async function readAloud(text: string, receipt: string) {
  stopVoice();
  const controller = new AbortController();
  const { signal } = controller;
  playback = { receipt, controller };
  updatePlayback();
  try {
    await play(text, signal, status);
  } catch (error) {
    if (!signal.aborted)
      status.textContent = error instanceof Error ? error.message : 'Could not play the reply.';
  } finally {
    if (playback?.controller === controller) {
      playback = null;
      updatePlayback();
    }
  }
}
export function listenButton(text: string, receipt: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'listen';
  button.dataset.receipt = receipt;
  updateListenButton(button);
  button.addEventListener('click', () => {
    if (playback?.receipt === receipt) stopVoice();
    else readAloud(text, receipt);
  });
  return button;
}
async function prepareMicrophone() {
  const canRecord =
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    window.AudioContext &&
    window.AudioWorkletNode &&
    window.OfflineAudioContext;
  if (canRecord && (await assetsPrepared('./whisper-assets/ready.json'))) {
    provider = 'whisper';
  } else if (Recognition) {
    provider = 'browser';
    $('#dictation-note').hidden = false;
    dictate.setAttribute('aria-describedby', 'dictation-note');
  } else {
    provider = 'unavailable';
  }
  syncComposerActions();
}

function beginBrowserDictation({ signal, onRecording, onProcessing }: Required<DictationOptions>) {
  if (!Recognition) throw Error('Microphone recording is unavailable in this browser.');
  const mic = new Recognition();
  mic.lang = navigator.language || document.documentElement.lang;
  mic.continuous = false;
  mic.interimResults = false;
  let abort: () => void = () => {};
  const result = new Promise<string>((resolve, reject) => {
    let transcript = '';
    abort = () => {
      reject(signal.reason);
      mic.abort();
    };
    signal.addEventListener('abort', abort, { once: true });
    mic.onstart = onRecording;
    mic.onresult = ({ results }) => {
      transcript = Array.from(results)
        .filter((result) => result.isFinal)
        .map((result) => result[0].transcript)
        .join(' ');
    };
    mic.onerror = ({ error }) => {
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        reject(
          new DOMException('Microphone access is off.', 'NotAllowedError'),
        );
      } else {
        reject(Error('Could not hear a question. Try again or type it.'));
      }
    };
    mic.onend = () => resolve(transcript);
    mic.start();
  }).finally(() => {
    signal.removeEventListener('abort', abort);
    mic.onstart = mic.onend = mic.onresult = mic.onerror = null;
  });
  return {
    result,
    stop() {
      onProcessing();
      mic.stop();
    },
  };
}

function insertTranscript(words: string) {
  const text = [question.value.trimEnd(), words.trim()]
    .filter(Boolean)
    .join(' ');
  question.value = truncate(text, question.maxLength);
  question.dispatchEvent(new Event('input', { bubbles: true }));
  status.textContent =
    text.length > question.maxLength
      ? 'Your message reached the character limit. Edit it before sending.'
      : '';
  question.focus({ preventScroll: true });
}

async function startDictation() {
  stopVoice();
  if (provider === 'unavailable') {
    status.textContent =
      'This browser cannot use dictation. You can type your message.';
    question.focus();
    return;
  }
  const current: Capture = { controller: new AbortController(), listening: false };
  capture = current;
  syncComposerActions();
  status.textContent = 'Waiting for microphone access…';
  try {
    const begin =
      provider === 'whisper' ? beginDictation : beginBrowserDictation;
    // Start capture inside the click so the browser can request microphone access.
    const session = begin({
      signal: current.controller.signal,
      onRecording() {
        if (capture !== current) return;
        current.listening = true;
        syncComposerActions();
        status.textContent = 'Listening…';
      },
      onProcessing() {
        if (capture !== current) return;
        current.listening = false;
        syncComposerActions();
        status.textContent = 'Transcribing…';
      },
    });
    current.stop = session.stop;
    const words = await session.result;
    if (capture !== current) return;
    if (!words.trim()) throw Error('No speech detected. Try again.');
    insertTranscript(words);
  } catch (error) {
    if (capture === current)
      status.textContent =
        error instanceof Error && error.name === 'NotAllowedError'
          ? 'Allow microphone access for this site, then tap the microphone again.'
          : error instanceof Error ? error.message : 'Could not start dictation.';
  } finally {
    if (capture === current) {
      capture = null;
      syncComposerActions();
    }
  }
}

dictate.addEventListener('click', () => {
  if (capture?.listening) capture.stop?.();
  else if (capture) stopVoice();
  else if (!question.readOnly) startDictation();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && capture) {
    event.preventDefault();
    stopVoice();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && capture) stopVoice();
});
window.addEventListener('pagehide', () => {
  stopVoice();
  releasePlayer();
});
prepareMicrophone();
