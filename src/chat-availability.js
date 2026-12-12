import { quickTopics } from '../pages/public/quick-answers.js';

export function dailyChatPause() {
  // The app's message budget and the Workers AI allowance both reset at midnight UTC.
  const reset = new Date();
  reset.setUTCHours(24, 0, 0, 0);
  const when = reset.toLocaleString('en-NZ', {
    timeZone: 'Pacific/Auckland',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    hour12: true,
  });
  return {
    message: `Chat is unavailable until ${when} (New Zealand time).`,
    availability: { reopensAt: reset.toISOString(), quickAnswers: quickTopics },
  };
}
