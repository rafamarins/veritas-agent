import assert from 'node:assert/strict';
import { checkChatHistory } from '../test/history.browser.ts';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium, webkit, type Request } from 'playwright';
import { appURL } from '../test/local-app.ts';

import type { FeedbackRequest } from '../pages/client/contracts.ts';
import type { Chat, Vote } from '../pages/client/model.ts';

interface StreamTrace {
  loading: { text: string; opacity: number[] } | null;
  first: string;
  last: string;
  updates: number;
  savedEarly: boolean;
  overflow: boolean;
}

declare global {
  interface Window {
    streamTrace: StreamTrace;
  }
}

const screenshot = process.argv.includes('--screenshots');
const browser = await (
  process.argv.includes('--webkit') ? webkit : chromium
).launch();
const context = await browser.newContext({
  viewport: { width: 1200, height: 760 },
});
const page = await context.newPage();
const external: string[] = [];
const errors: string[] = [];
const votes: FeedbackRequest[] = [];
const index: { records: { id: string; passages: { text: string }[] }[] } = JSON.parse(
  await readFile(new URL('../src/guide/reference-index.json', import.meta.url), 'utf8'),
);
page.on('pageerror', (e) => errors.push(e.message));
page.on('request', (r) => {
  if (r.url().startsWith('http') && new URL(r.url()).origin !== appURL.origin)
    external.push(r.url());
  if (r.url() === new URL('api/feedback', appURL).href)
    votes.push(r.postDataJSON());
});
const read = (tab = page) =>
  tab.evaluate(() => {
    const chats: Chat[] = JSON.parse(
      localStorage.getItem('veritas-agent.chats.v2') || '[]',
    );
    return (
      chats.find((chat) => '#chat/' + chat.id === location.hash)?.messages || []
    );
  });
async function submit(question: string, reducedMotion = false) {
  await page.emulateMedia({
    reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
  });
  const prior = (await read()).length;
  await page.evaluate((prior) => {
    const thread = document.querySelector('#thread');
    if (!thread) throw Error('No chat thread found.');
    const trace: StreamTrace = {
      loading: null,
      first: '',
      last: '',
      updates: 0,
      savedEarly: false,
      overflow: false,
    };
    window.streamTrace = trace;
    const observer = new MutationObserver(() => {
      const answer = thread.querySelector('.turn:last-child .answer');
      if (document.querySelector<HTMLButtonElement>('#send')?.disabled === false) {
        if (trace.loading) observer.disconnect();
        return;
      }
      if (!answer) return;
      if (answer.classList.contains('is-reading')) {
        const effect = answer.getAnimations()[0]?.effect;
        trace.loading = {
          text: answer.textContent,
          opacity: effect instanceof KeyframeEffect
            ? effect.getKeyframes().map((frame) => Number(frame.opacity))
            : [],
        };
      } else if (answer.textContent !== trace.last) {
        trace.first ||= answer.textContent;
        trace.last = answer.textContent;
        trace.updates++;
        const chats: Chat[] = JSON.parse(
          localStorage.getItem('veritas-agent.chats.v2') || '[]',
        );
        const saved = chats.find(
          (chat) => '#chat/' + chat.id === location.hash,
        );
        trace.savedEarly ||=
          (saved?.messages.length || 0) !== prior ||
          Boolean(answer.parentElement?.querySelector('.answer-feedback'));
        trace.overflow ||= document.documentElement.scrollWidth > innerWidth;
      }
    });
    observer.observe(thread, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }, prior);
  await page.getByRole('textbox', { name: 'Your question' }).fill(question);
  await page.locator('#send').click();
  await page.waitForFunction(
    () =>
      document.querySelector<HTMLButtonElement>('#send')?.disabled === false &&
      document.querySelector('#status')?.textContent !== 'Finding sources…',
    null,
    { timeout: 150000 },
  );
  assert.equal(
    await page.locator('#status').textContent(),
    'Reply saved on this device.',
  );
  const turn = (await read()).at(-1);
  assert.ok(turn, 'The finished reply should be saved.');
  assert.equal(
    turn.mode,
    'assistant',
    'Expected a cited model reply for the fictional visit.',
  );
  assert.doesNotMatch(turn.answer, /local information memorandum/i);
  const trace = await page.evaluate(() => window.streamTrace);
  assert.ok(trace.loading);
  assert.equal(trace.loading.text, 'Reading the guide and references…');
  assert.deepEqual(trace.loading.opacity, reducedMotion ? [] : [0.5, 1]);
  assert.ok(trace.updates > 1 && trace.first.length < turn.answer.length);
  assert.ok(turn.answer.startsWith(trace.first));
  assert.equal(trace.savedEarly, false);
  assert.equal(trace.overflow, false);
  assert.equal(await page.locator('.is-reading').count(), 0);
  return turn;
}
try {
  if (appURL.pathname === '/outros/home-veritas/ask/') {
    const guideURL = new URL('../', appURL);
    const topicURL = new URL('?lang=es#/records', guideURL);
    const topicPath = topicURL.pathname + topicURL.search + topicURL.hash;
    const chatRequests: string[] = [];
    const trackChat = (request: Request) => {
      if (request.url().startsWith(appURL.href)) chatRequests.push(request.url());
    };
    page.on('request', trackChat);
    await page.goto(topicURL.href);
    const launcher = page.locator('#ask-launcher');
    const dialog = page.locator('#ask-dialog');
    await page.locator('body:not([data-loading]) #ask-launcher').waitFor();
    assert.equal(chatRequests.length, 0);
    const pendingModule = Promise.withResolvers<void>();
    await page.route(new URL('app.js', appURL).href, async (route) => {
      await pendingModule.promise;
      await route.continue();
    }, { times: 1 });
    await launcher.click();
    const chat = page.frameLocator('#ask-frame');
    const draft = chat.getByRole('textbox', { name: 'Your question' });
    await draft.fill('Which documents should I bring to a viewing?');
    pendingModule.resolve();
    await chat.locator('.panel-content').waitFor();
    assert.equal(await draft.inputValue(), 'Which documents should I bring to a viewing?');
    await chat.getByRole('heading', { name: 'A few places to start' }).waitFor();
    assert.ok(await draft.evaluate((field) => {
      if (!(field instanceof HTMLTextAreaElement) || !field.form) return false;
      const form = field.form;
      const style = getComputedStyle(form);
      const available = form.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return field.offsetWidth >= available - 1;
    }), 'The desktop question field fills its composer row.');
    assert.equal(page.url(), topicURL.href);
    await draft.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await launcher.evaluate((button) => button === document.activeElement), true);
    await launcher.click();
    assert.equal(await draft.inputValue(), 'Which documents should I bring to a viewing?');
    await page.locator('#ask-close').click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(page.url(), topicURL.href);
    page.off('request', trackChat);

    // Direct chat links still lead back to the guide before the module loads.
    for (const [from, expected] of [
      [topicPath, topicURL.href],
      ['https://example.org/outros/home-veritas/', guideURL.href],
      ['/outros/', guideURL.href],
    ]) {
      const entry = new URL(appURL);
      entry.searchParams.set('from', from);
      const response = await context.request.get(entry.href);
      assert.ok((await response.text()).includes('href="' + expected.slice(appURL.origin.length) + '"'));
    }
  }
  await checkChatHistory(browser, appURL.href);
  await page.goto(new URL('#/ask', appURL).href);
  assert.equal(new URL(page.url()).hash, '');
  assert.equal(
    await page.getByRole('heading', { level: 1 }).textContent(),
    'Ask Veritas.',
  );
  await page.evaluate(() => document.fonts.ready);
  if (screenshot) {
    await mkdir('docs', { recursive: true });
    await page.screenshot({ path: 'docs/ask-veritas.png' });
  }
  const first = await submit(
    'I saw a garage converted into a bedroom at an open home. Which council records should I ask for?',
  );
  const source = first.citations.find((c) => c.kind === 'reference');
  assert.ok(source?.quote && source.title);
  const { quote } = source;
  assert.ok(
    index.records
      .find((r) => r.id === source.sourceId)
      ?.passages.some((p) => p.text.includes(quote)),
  );
  await page
    .getByText(source.quote + (source.shortened ? '…' : ''), { exact: true })
    .waitFor();
  assert.equal(
    await page
      .getByRole('link', { name: source.title, exact: true })
      .getAttribute('href'),
    source.url,
  );
  await page.reload();
  assert.equal((await read())[0].id, first.id);
  if (!screenshot) await page.setViewportSize({ width: 390, height: 844 });
  const second = await submit(
    'The council paperwork only mentions a carport. Does that answer my earlier question?',
    true,
  );
  assert.match(second.answer, /garage|bedroom/i);
  assert.match(second.answer, /carport/i);
  assert.doesNotMatch(
    second.answer,
    /(?:requires?|needs?|obtain|apply for) (?:a )?retrospective (?:building )?consent/i,
  );
  assert.ok(second.citations.some((c) => c.kind === 'reference'));
  const last = page.locator('article.turn').last();
  if (screenshot) {
    const box = await last.boundingBox();
    assert.ok(box);
    const height = Math.ceil(box.height) + 320;
    await page.setViewportSize({ width: 1200, height: Math.max(760, height) });
    await page.mouse.move(0, 0);
    await last.scrollIntoViewIfNeeded();
    await last.screenshot({ path: 'docs/cited-reply.png' });
  }
  async function vote(label: string, value: Vote) {
    await last.getByRole('button', { name: label, exact: true }).click();
    await page.waitForFunction(
      (v) => {
        const chats: Chat[] = JSON.parse(localStorage.getItem('veritas-agent.chats.v2') || '[]');
        return chats.find((chat) => '#chat/' + chat.id === location.hash)?.messages.at(-1)?.vote === v;
      },
      value,
    );
    assert.equal(
      await last
        .getByRole('button', { name: label, exact: true })
        .getAttribute('aria-pressed'),
      String(value !== 0),
    );
  }
  await vote('Helpful', 1);
  await page.reload();
  assert.equal(
    await last
      .getByRole('button', { name: 'Helpful', exact: true })
      .getAttribute('aria-pressed'),
    'true',
  );
  await vote('Not helpful', -1);
  await vote('Not helpful', 0);
  assert.deepEqual(
    votes.map((v) => v.vote),
    [1, -1, 0],
  );
  assert.ok(
    votes.every(
      (v) =>
        Object.keys(v).sort().join(',') === 'receipt,vote' &&
        v.receipt === second.receipt,
    ),
  );
  const anotherTab = await context.newPage();
  await anotherTab.goto(appURL.href);
  await anotherTab.locator('#chat-list a').first().click();
  await anotherTab.locator('article.turn').first().waitFor();
  assert.equal((await read(anotherTab)).length, 2);
  const other = await browser.newContext();
  const separate = await other.newPage();
  await separate.goto(appURL.href);
  assert.deepEqual(await read(separate), []);
  await other.close();
  assert.equal(
    (await context.request.get(new URL('api/chat', appURL).href)).status(),
    405,
  );
  assert.deepEqual(
    (await context.cookies()).filter((c) => c.name === 'veritas'),
    [],
  );
  assert.equal(
    (
      await context.request.post(new URL('api/feedback', appURL).href, {
        headers: { origin: 'https://example.org' },
        data: {},
      })
    ).status(),
    403,
  );
  for (const width of [320, 390, 1024]) {
    await page.setViewportSize({ width, height: 840 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.equal(
      (await page.locator('#send .block-arrow').boundingBox())?.width,
      width <= 740 ? 27 : 36,
    );
    assert.equal(
      (
        await last
          .getByRole('button', { name: 'Helpful', exact: true })
          .boundingBox()
      )?.width,
      44,
    );
  }
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Clear chat' }).click();
  await anotherTab.locator('.starters:visible').waitFor();
  await page.reload();
  assert.deepEqual(await read(), []);
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  console.log(
    'Passed streamed replies, loading pulse and reduced motion, source quote, two-turn recall, device storage, isolated browser, update/remove vote, clear across tabs and responsive controls.',
  );
} finally {
  await browser.close();
}
