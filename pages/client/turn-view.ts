import { $, element } from './dom.ts';
import type { Citation, Message, Vote } from './model.ts';
import { listenButton } from './voice.ts';

function citationFigure(c: Citation) {
  const fig = element('figure', 'citation'),
    caption = element('figcaption');
  const title = c.title || c.sourceId;
  const passages = [c, ...(c.additionalQuotes ?? [])];
  for (const { quote, shortened } of passages) {
    if (quote) fig.append(element('blockquote', '', quote + (shortened ? '…' : '')));
  }
  if (c.url && /^https:\/\//u.test(c.url)) {
    const a = element('a', '', title);
    a.href = c.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.append(
      $('.guide-link .block-arrow').cloneNode(true),
    );
    caption.append(a);
  } else caption.append(document.createTextNode(title));
  const date = c.checkedOn
    ? new Intl.DateTimeFormat('en-NZ', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(c.checkedOn + 'T00:00:00Z'))
    : '';
  caption.append(
    element(
      'small',
      '',
      [
        c.publisher,
        c.kind === 'lookup' ? 'Lookup tool' : [...new Set(passages.map((p) => p.section).filter(Boolean))].join(' / '),
        date ? 'Source checked ' + date : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  fig.append(caption);
  return fig;
}
export function turnView(
  turn: Message | Pick<Message, 'question' | 'answer'>,
  last: boolean,
  voting: ReadonlySet<string>,
  rate: (turn: Message, value: Vote) => void,
) {
  const guide = 'mode' in turn && turn.mode === 'guide';
  const row = element('article', 'turn');
  const q = element('p', 'question', turn.question);
  q.prepend(element('span', 'visually-hidden', guide ? 'Guide question: ' : 'You asked: '));
  row.append(
    q,
    element('h2', 'author', guide ? 'Quick answer' : 'Veritas'),
    element(
      'p',
      turn.answer ? 'answer' : 'answer is-reading',
      turn.answer || 'Reading the guide and references…',
    ),
  );
  if (!('id' in turn)) return row;
  if (turn.citations.length) {
    const details = element('details', 'sources');
    details.open = last;
    details.append(
      element(
        'summary',
        '',
        turn.citations.length === 1
          ? 'Source'
          : 'Sources (' + turn.citations.length + ')',
      ),
    );
    for (const c of turn.citations) details.append(citationFigure(c));
    row.append(details);
  }
  if (turn.receipt) {
    const controls = element('div', 'answer-feedback');
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', 'Rate this answer');
    const ratings: [Vote, string][] = [
      [1, 'Helpful'],
      [-1, 'Not helpful'],
    ];
    for (const [value, label] of ratings) {
      const button = element('button', 'vote');
      button.id = 'vote-' + turn.id + '-' + value;
      button.type = 'button';
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-pressed', String(turn.vote === value));
      button.title = label;
      button.disabled = voting.has(turn.receipt);
      const icon = document.importNode($('#thumb', HTMLTemplateElement).content, true);
      if (value === -1) icon.querySelector('svg')?.classList.add('down');
      button.append(icon);
      button.addEventListener('click', () => rate(turn, value));
      controls.append(button);
    }
    row.append(controls, listenButton(turn.answer, turn.receipt));
  }
  return row;
}
