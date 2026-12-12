import {
  chatLimit,
  chatPayload,
  onHistoryChange,
  readHistory,
  savedToDevice,
  updateHistory,
} from './history.ts';
import { parseProperty } from './property.ts';
import { propertyPanel } from './property-view.ts';
import { quickTopics } from './quick-answers.ts';
import { trimQuestion } from './text.ts';
import { limits } from './contracts.ts';
import { isAvailability, isRecord, type Availability, type Message, type Vote } from './model.ts';
import { $, element } from './dom.ts';
import { ask, ChatPaused, sendVote } from './requests.ts';
import { turnView } from './turn-view.ts';
import { stopVoice, syncComposerActions } from './voice.ts';

const form = $('#composer', HTMLFormElement),
  question = $('#question', HTMLTextAreaElement),
  thread = $('#thread'),
  quickAnswers = $('#quick-answers'),
  clear = $('#clear', HTMLButtonElement),
  status = $('#status');
question.maxLength = limits.question;
let checksPanel: HTMLElement | null = null;
let propertyDraft = false;
const embedded = document.body.hasAttribute('data-embedded');
if (embedded) {
  const content = document.createElement('div');
  content.className = 'panel-content';
  $('main').prepend(content);
  content.append($('.hero'), $('#library'), $('.starters'), thread, quickAnswers);
  $('#continue-composer').after($('.return-note'));

  if (window.parent !== window) {
    window.addEventListener('message', (event) => {
      if (event.source !== window.parent || event.origin !== location.origin) return;
      if (event.data?.type === 'veritas:pause') {
        dismissChecks();
        stopVoice();
        return;
      }
      if (new URLSearchParams(location.search).get('embed') !== '1') return;
      const checks = parseProperty(event.data);
      if (!checks) return;
      // A buyer may type their own question instead of choosing a suggestion.
      if (!question.value && !sending && !$('#dictate').hasAttribute('data-active')) {
        history.replaceState(null, '', '#new');
        navigate({ focus: false });
      }
      dismissChecks();
      checksPanel = propertyPanel(checks, startPropertyChat, () => {
        dismissChecks();
        question.focus();
      });
      $('.hero').after(checksPanel);
      syncComposerActions();
      content.scrollTop = 0;
      if (!question.value && !sending) $('#property-title').focus({ preventScroll: true });
    });
    window.addEventListener('keydown', (event) => {
      // Dictation handles Escape on the document before it reaches the window.
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat)
        return;
      event.preventDefault();
      window.parent.postMessage({ type: 'veritas:close' }, location.origin);
    });
  }
}

let chats = readHistory();
function routeId() {
  return /^#chat\/(previous|[a-f0-9-]{36})$/.exec(location.hash)?.[1];
}
const currentChat = () => chats.find((chat) => chat.id === routeId());
let requestController: AbortController | null = null;

let sending = false;
let pending: Pick<Message, 'question' | 'answer'> | null = null;
const voting = new Set<string>();
if (location.hash.startsWith('#/'))
  history.replaceState(null, '', location.pathname + location.search);

const availabilityKey = 'veritas-agent.daily-limit';
let reopenTimer: number | undefined;
let paused = false;
let selectedGuideTurn: Message | null = null;

function dismissChecks() {
  if (checksPanel && question.value && !currentChat()) propertyDraft = true;
  checksPanel?.remove();
  checksPanel = null;
}

function startPropertyChat(draft: string) {
  if (sending || paused || $('#send', HTMLButtonElement).disabled) return;
  if (question.value) {
    status.textContent = 'Send or clear your draft before choosing a question.';
    question.focus();
    return;
  }
  beginPropertyChat();
  stopVoice();
  render();
  question.value = draft;
  question.rows = 5;
  question.focus();
  question.setSelectionRange(0, 0);
  question.scrollTop = 0;
  $('.panel-content').scrollTop = 0;
  status.textContent = 'Review your question before sending.';
}

function beginPropertyChat() {
  history.replaceState(null, '', '#new');
  selectQuickTopic(null);
  propertyDraft = true;
}

function selectQuickTopic(item: typeof quickTopics[number] | null) {
  const answer = $('#quick-answer');
  for (const button of document.querySelectorAll<HTMLButtonElement>('#quick-topics button'))
    button.setAttribute('aria-pressed', String(button.dataset.topic === item?.id));
  answer.replaceChildren();
  selectedGuideTurn = null;
  if (!item) return;
  const link = element('a', '', item.source);
  link.href = item.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  answer.append(element('h3', '', item.question), element('p', '', item.answer), link);
  selectedGuideTurn = {
    id: crypto.randomUUID(),
    mode: 'guide',
    question: item.question,
    answer: item.answer,
    citations: [{ sourceId: item.id, title: item.source, url: item.url }],
  };
  if (!paused) question.placeholder = 'Ask a follow-up…';
}

for (const item of quickTopics) {
  const button = element('button', '', item.label);
  button.type = 'button';
  button.dataset.topic = item.id;
  button.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-controls', 'quick-answer');
  button.addEventListener('click', () => selectQuickTopic(item));
  $('#quick-topics').append(button);
}

function pauseChat(availability: Availability, notice: string) {
  const remaining = Date.parse(availability.reopensAt) - Date.now();
  if (!(remaining > 0)) return;
  paused = true;
  $('#reopening-notice').textContent = notice;
  try {
    sessionStorage.setItem(availabilityKey, JSON.stringify({
      availability: { reopensAt: availability.reopensAt }, notice,
    }));
  } catch {}
  clearTimeout(reopenTimer);
  reopenTimer = setTimeout(() => {
    const hadFocus = quickAnswers.contains(document.activeElement);
    paused = false;
    try { sessionStorage.removeItem(availabilityKey); } catch {}
    render();
    status.textContent = 'Chat is available again.';
    if (hadFocus && quickAnswers.hidden) question.focus();
  }, remaining);
}

function render() {
  const messages = currentChat()?.messages || [];
  const list = pending ? [...messages, ...(selectedGuideTurn ? [selectedGuideTurn] : []), pending] : messages;
  const library = $('#library');
  library.hidden = Boolean(
    list.length || location.hash === '#new' || !chats.length,
  );
  if (!library.hidden) {
    $('#chat-list').replaceChildren(
      ...chats.map((chat) => {
        const item = element('li');
        const link = element('a', '', chat.title);
        link.href = '#chat/' + chat.id;
        item.append(link);
        return item;
      }),
    );
  }
  $('#chat-nav').hidden = !list.length && location.hash !== '#new';
  const active = list.length > 0;
  status.classList.toggle('visually-hidden', sending);
  document.body.toggleAttribute('data-chat', active);
  clear.hidden = !messages.length;
  clear.disabled = sending;
  thread.hidden = !active;
  const slot = $(embedded || active ? '#continue-composer' : '#start-composer');
  if (form.parentElement !== slot) slot.append(form);
  question.placeholder = active || selectedGuideTurn
    ? 'Ask a follow-up…'
    : 'What would you like to know?';
  thread.replaceChildren(
    ...list.map((t, i) => turnView(t, i === list.length - 1, voting, rate)),
  );
  quickAnswers.hidden = active && !paused && (!selectedGuideTurn || sending);
  if (paused || active) {
    if (thread.nextElementSibling !== quickAnswers) thread.after(quickAnswers);
  } else if (quickAnswers.nextElementSibling !== $('.starters')) {
    $('.starters').before(quickAnswers);
  }
  question.readOnly = sending || paused;
  form.hidden = paused && !question.value;
  const label = $('label[for="question"]');
  label.classList.toggle('visually-hidden', !paused);
  label.textContent = paused ? 'Your unsent question' : 'Your question';
  $('.starters').hidden = paused || propertyDraft;
  const skip = $('.skip', HTMLAnchorElement);
  skip.href = paused ? '#quick-title' : '#question';
  skip.textContent = paused ? 'Skip to quick answers' : 'Skip to your question';
  document.body.toggleAttribute('data-chat-paused', paused);
  $('#reopening-notice').hidden = !paused || messages.at(-1)?.answer === $('#reopening-notice').textContent;
  syncComposerActions();
}
function appendAnswer(text: string) {
  if (!pending) return;
  const answer = $('#thread .turn:last-child .answer');
  if (!pending.answer) {
    answer.classList.remove('is-reading');
    answer.textContent = '';
    status.textContent = 'Writing the answer…';
  }
  pending.answer += text;
  answer.textContent = pending.answer;
}
async function rate(turn: Message, value: Vote) {
  if (!turn.receipt || voting.has(turn.receipt)) return;
  const id = routeId();
  const focus = document.activeElement?.id;
  voting.add(turn.receipt);
  render();
  try {
    const vote = turn.vote === value ? 0 : value;
    await sendVote({ receipt: turn.receipt, vote });
    await updateHistory((all) =>
      all.map((chat) =>
        chat.id === id
          ? {
              ...chat,
              messages: chat.messages.map((m) =>
                m.id === turn.id ? { ...m, vote } : m,
              ),
            }
          : chat,
      ),
    );
    if (id === routeId())
      status.textContent = vote ? 'Feedback saved.' : 'Feedback removed.';
  } catch (e) {
    if (id === routeId()) status.textContent = e instanceof Error ? e.message : 'Feedback could not be saved.';
  } finally {
    voting.delete(turn.receipt);
    chats = readHistory();
    render();
    if (focus && document.activeElement === document.body)
      document.getElementById(focus)?.focus({ preventScroll: true });
  }
}
function showLatest() {
  requestAnimationFrame(() => {
    const turn = thread.lastElementChild;
    if (!turn) return;
    if (embedded) {
      const content = $('.panel-content');
      content.scrollTop += turn.getBoundingClientRect().top - content.getBoundingClientRect().top;
    } else {
      turn.scrollIntoView({ block: 'start' });
    }
  });
}
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = trimQuestion(question.value);
  if (!text || $('#send', HTMLButtonElement).disabled) return;
  // An unfinished draft can keep the previous chat open through a handoff.
  // Typed questions need the same isolation as suggested questions.
  const before = checksPanel ? undefined : currentChat();
  if (!before && chats.length >= chatLimit) {
    status.textContent = 'Clear a saved chat to make room for a new one.';
    return;
  }
  if (checksPanel) beginPropertyChat();
  const id = before?.id || crypto.randomUUID();
  const guideTurn = selectedGuideTurn;
  const propertyChat = propertyDraft || before?.propertyChat === true;
  dismissChecks();
  const controller = new AbortController();
  stopVoice();
  requestController = controller;
  sending = true;
  pending = { question: text, answer: '' };
  question.value = '';
  question.readOnly = true;
  status.textContent = 'Finding sources…';
  render();
  showLatest();
  try {
    const payload = chatPayload(
      [...(before?.messages || []), ...(guideTurn ? [guideTurn] : [])],
      text,
      propertyChat ? 'bypass' : undefined,
    );
    const { availability, ...reply } = await ask(
      payload,
      (delta) => {
        if (requestController === controller) appendAnswer(delta);
      },
      controller.signal,
    );
    if (controller.signal.aborted) return;
    if (availability) pauseChat(availability, reply.answer);
    const appended = await updateHistory((all) => {
      if (controller.signal.aborted) return null;
      const chat = all.find((item) => item.id === id);
      if (chat?.messages.at(-1)?.id !== before?.messages.at(-1)?.id)
        return null;
      if (!chat && all.length >= chatLimit)
        throw Error('Clear a saved chat to make room for a new one.');
      const turn: Message = {
        id: crypto.randomUUID(),
        question: text,
        ...reply,
        vote: 0,
      };
      return [
        {
          id,
          ...(propertyChat && { propertyChat: true }),
          title: chat?.title || text,
          messages: [...(chat?.messages || []), ...(guideTurn ? [guideTurn] : []), turn].slice(-30),
        },
        ...all.filter((item) => item.id !== id),
      ];
    });
    if (controller.signal.aborted) return;
    if (!appended)
      throw Error(
        'This chat changed in another tab. Check the latest message and send again.',
      );
    propertyDraft = false;
    question.rows = 2;
    selectQuickTopic(null);
    if (!before) {
      if (embedded) history.replaceState(null, '', '#chat/' + id);
      else history.pushState(null, '', '#chat/' + id);
    }
    status.textContent = savedToDevice()
      ? 'Reply saved on this device.'
      : 'Browser storage is unavailable. This reply will last until you close the tab.';
  } catch (e) {
    if (controller.signal.aborted) return;
    propertyDraft = propertyChat;
    question.value = text;
    if (e instanceof ChatPaused) pauseChat(e.availability, e.message);
    status.textContent = e instanceof ChatPaused && paused ? ''
      : e instanceof Error ? e.message : 'Unable to finish this request.';
  } finally {
    if (requestController !== controller) return;
    requestController = null;
    chats = readHistory();
    pending = null;
    sending = false;
    render();
    if (paused) $('#quick-title').focus();
  }
});
question.addEventListener('keydown', (event) => {
  if (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.isComposing &&
    !sending
  ) {
    event.preventDefault();
    form.requestSubmit();
  }
});
for (const btn of document.querySelectorAll('.starter'))
  btn.addEventListener('click', () => {
    selectQuickTopic(null);
    question.value = btn.firstChild?.textContent?.trim() ?? '';
    form.requestSubmit();
  });
clear.addEventListener('click', async () => {
  if (sending || !confirm('Clear the saved conversation on this device?'))
    return;
  const id = routeId();
  await updateHistory((all) => all.filter((chat) => chat.id !== id));
  history.replaceState(null, '', location.pathname + location.search);
  navigate();
  status.textContent = 'Conversation cleared.';
});
function navigate({ focus = true, keepDraft = false } = {}) {
  stopVoice();
  requestController?.abort();
  requestController = null;
  pending = null;
  sending = false;
  question.readOnly = false;
  dismissChecks();
  propertyDraft = false;
  question.rows = 2;
  if (!keepDraft) {
    question.value = '';
    selectQuickTopic(null);
  }
  status.textContent = '';
  chats = readHistory();
  if (routeId() && !currentChat())
    history.replaceState(null, '', location.pathname + location.search);
  render();
  if (focus) {
    const heading = embedded
      ? document.querySelector<HTMLElement>('.turn .author, #library:not([hidden]) h2') || question
      : $('#page-title');
    if (heading !== question) heading.tabIndex = -1;
    const target = location.hash === '#new' ? question : heading;
    (target === question && paused ? $('#quick-title') : target)
      .focus({ preventScroll: true });
    if (embedded) $('.panel-content').scrollTop = 0;
    else window.scrollTo(0, 0);
  }
}
$('.skip').addEventListener('click', (event) => {
  event.preventDefault();
  (paused ? $('#quick-title') : question).focus();
});
if (embedded) {
  // Frame history is shared with the tab. Back should take the buyer to the previous guide topic.
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>('#library a, #chat-nav a');
    if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.replaceState(null, '', link.href);
    navigate();
  });
} else {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href="#"], a[href="#new"]')) {
    link.addEventListener('click', () => {
      if (link.href === location.href) navigate();
    });
  }
}
window.addEventListener('hashchange', () => navigate());
onHistoryChange(() => {
  chats = readHistory();
  if (routeId() && !currentChat()) navigate();
  else render();
});
try {
  const saved: unknown = JSON.parse(sessionStorage.getItem(availabilityKey) || 'null');
  if (isRecord(saved) && isAvailability(saved.availability) && typeof saved.notice === 'string' &&
      Date.parse(saved.availability.reopensAt) > Date.now())
    pauseChat(saved.availability, saved.notice);
  else sessionStorage.removeItem(availabilityKey);
} catch {}
navigate({ focus: false, keepDraft: true });
