import { questionPadding } from './contracts.ts';

// Pydantic and JavaScript disagree on some whitespace. Use the same character set.
export function trimQuestion(text: string) {
  let start = 0, end = text.length;
  while (start < end && questionPadding.includes(text[start])) start++;
  while (end > start && questionPadding.includes(text[end - 1])) end--;
  return text.slice(start, end);
}

// HTML maxlength counts UTF-16 code units. Keep a trailing surrogate pair intact.
export function truncate(text: string, limit: number) {
  const end = text.charCodeAt(limit - 1);
  return text.slice(0, end >= 0xd800 && end <= 0xdbff ? limit - 1 : limit);
}
