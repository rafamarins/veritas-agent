import { element } from './dom.ts';
import { labels, propertyOptions, type Checks } from './property.ts';

export function propertyPanel(checks: Checks, choose: (draft: string) => void, dismiss: () => void) {
  const panel = element('section', 'reading property');
  panel.setAttribute('aria-labelledby', 'property-title');
  const heading = element('h2', '', 'Your Auckland checks');
  heading.id = 'property-title';
  heading.tabIndex = -1;
  const close = element('button', 'dismiss', 'Dismiss');
  close.type = 'button';
  close.addEventListener('click', dismiss);
  panel.append(heading, close, element('p', '',
    'No match or an unknown result doesn’t rule out flooding or other risks.'),
    element('p', '', 'Choose a question to edit in a new chat. Only what you send goes to Veritas.'));

  for (const { label, question, draft, status } of propertyOptions(checks)) {
    const button = element('button', 'property-option');
    button.type = 'button';
    button.append(element('strong', '', label));
    if (status) button.append(element('span', status, labels[status]));
    button.append(element('span', 'suggestion', question));
    button.addEventListener('click', () => choose(draft));
    panel.append(button);
  }
  return panel;
}
