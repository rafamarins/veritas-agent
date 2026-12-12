---
name: verify-veritas
description: Verify the single-page chat, anonymous feedback and daily answer review.
---

Run `npm test` and `npm run build`. Install Promptfoo once with `npm run eval:setup`. With the local app and Ollama running, run `npm run eval` for all 17 buyer cases using the Python grader, `npm run test:journey` and the same journey with `-- --webkit`. Inspect the app at desktop and mobile widths.

The journeys, voice checks and evals default to the standalone local app. Set `VERITAS_BASE_URL` to the local preview’s full chat URL, including `/outros/home-veritas/ask/`, to exercise the guide integration. The mounted journey checks the guide’s popup, keyboard dismissal, draft retention and direct chat return links.

The browser checks a publisher quote, follow-up after reload, separate browsers, changing and removing a vote, and clearing chat across tabs. Run `npm run test:history` for legacy migration, reopening a chat and isolated follow-up context. Run `npm run test:voice` for one-click dictation, cancellation, explicit sending and manual playback. After `npm run voice:prepare`, run `npm run test:voice -- --kokoro` for non-silent playback and `npm run test:transcribe` for a recording transcribed on-device into an editable draft. Repeat with `npm run test:voice -- --kokoro --webkit` and `npm run test:transcribe -- --webkit`. Only generate README images with the fictional journey and `-- --screenshots`.

For reference changes, run `npm run references:refresh`. Check a quotation against the publisher and confirm failed fetches keep their earlier check dates. For review changes, set `TYPESAFE_API_KEY` for the Python preview and enable the local Worker review flag as described in the README. Run `npm run review:local`. Check the stored decision and repeat the day to verify idempotence.

Before publication, inspect the tracked files and reachable commit history for local settings, credentials and private transcripts.
