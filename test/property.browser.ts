import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium, webkit } from 'playwright';
import type { ChatRequest } from '../pages/client/contracts.ts';
import { appURL } from './local-app.ts';

const fixture = {
  type: 'veritas:property', version: 1, region: 'auckland',
  checks: [
    { id: 'flow', status: 'mapped' },
    { id: 'landslide', status: 'no-match' },
    { id: 'stormwater', status: 'unknown' },
    { id: 'zoning', status: 'mapped' },
  ],
};
const live = process.argv.includes('--live');
const engine = process.argv.includes('--webkit') ? webkit : chromium;
const browser = await engine.launch();
try {
  for (const width of [1200, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 812 } });
    const requests: ChatRequest[] = [];
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    // Model the guide mount without changing standalone Pages' frame-ancestors policy.
    const parentURL = new URL('fixture', appURL);
    await page.route(parentURL.href, route => route.fulfill({
      contentType: 'text/html',
      body: `<style>body{margin:0}iframe{width:min(100%,560px);height:100%;border:0}</style>
        <iframe src="./ask/?embed=1"></iframe>`,
    }));
    await page.route(new URL('ask/**', appURL).href, async route => {
      const path = new URL(route.request().url()).pathname.slice(new URL('ask/', appURL).pathname.length);
      if (path === 'api/chat') {
        requests.push(route.request().postDataJSON());
        if (!live || width !== 1200 || requests.length > 3) return route.fulfill({
          contentType: 'application/x-ndjson',
          body: JSON.stringify({ type: 'done', reply: {
            answer: 'Ask for the council records.', mode: 'assistant',
            citations: [], receipt: crypto.randomUUID(),
          } }) + '\n',
        });
      }
      if (path) return route.continue({ url: new URL(path, appURL).href });
      const response = await route.fetch({ url: appURL.href });
      const html = await response.text();
      return route.fulfill({
        contentType: 'text/html', headers: { 'content-security-policy': "frame-ancestors 'self'" },
        body: html.replace('<body>', '<body data-embedded>'),
      });
    });
    await page.goto(parentURL.href);
    const child = page.frames()[1];
    const post = (data = fixture) => page.evaluate(message => {
      document.querySelector('iframe')!.contentWindow!.postMessage(message, location.origin);
    }, data);
    const input = child.locator('#question');
    const panel = child.locator('.property');
    await child.locator('.panel-content').waitFor();
    await child.evaluate(data => {
      window.dispatchEvent(new MessageEvent('message', { data, source: window.parent, origin: 'https://example.org' }));
      window.dispatchEvent(new MessageEvent('message', { data, source: window, origin: location.origin }));
    }, fixture);
    assert.equal(await panel.count(), 0);
    // A ready frame and a newly loaded frame both accept the same envelope.
    await page.evaluate(message => {
      const frame = document.querySelector('iframe')!;
      frame.addEventListener('load', () => frame.contentWindow!.postMessage(message, location.origin), { once: true });
      frame.src = './ask/?embed=1';
    }, fixture);
    await panel.waitFor();
    await page.evaluate(() => {
      document.querySelector('iframe')!.contentWindow!.postMessage({ type: 'veritas:pause' }, location.origin);
    });
    await panel.waitFor({ state: 'detached' });
    await input.fill('My fictional unfinished draft');
    await post();
    const flow = panel.getByRole('button', { name: /Flooding/ });
    await flow.click();
    assert.equal(await input.inputValue(), 'My fictional unfinished draft');
    await input.fill('');
    await post();
    await panel.getByRole('button', { name: /Shallow landslides/ }).click();
    assert.match(await input.inputValue(), /no match for moderate or higher shallow landslide/);
    await input.fill('');
    await panel.getByRole('button', { name: /Base zoning/ }).click();
    assert.match(await input.inputValue(), /identified the base zone at the address point/);
    await input.fill('');
    await panel.getByRole('button', { name: /Stormwater/ }).click();
    assert.match(await input.inputValue(), /couldn’t confirm a stormwater feature/);
    await input.fill('');
    await post({ ...fixture, checks: fixture.checks.map(c => ({ ...c, status: 'no-match' })) });
    await panel.locator('.no-match').nth(3).waitFor();
    await flow.click();
    assert.match(await input.inputValue(), /Flooding is still possible/);
    await input.fill('');
    await post();
    await panel.locator('.mapped').first().waitFor();
    assert.equal(await panel.count(), 1);
    assert.equal(await child.evaluate(() => localStorage.length), 0);
    assert.ok(await child.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll('.property-option')].every(b => b.getBoundingClientRect().height >= 44)));
    const capture = async (stage: string) => {
      if (!process.argv.includes('--screenshots')) return;
      await mkdir('test-results', { recursive: true });
      await page.locator('iframe').screenshot({ path: `test-results/property-${width}-${stage}.png` });
    };
    await capture('checks');
    await flow.click();
    const draft = await input.inputValue();
    assert.match(draft, /a flood plain, flood prone area or overland flow path/);
    await capture('draft');
    await input.fill(draft + ' What about blocked drains?');
    assert.equal(requests.length, 0);
    async function send(turn: number) {
      await child.locator('#send').click();
      await child.locator('.answer-feedback').nth(turn - 1).waitFor({ timeout: 140000 });
      if (live && width === 1200 && requests.length <= 3) {
        const latest = child.locator('.turn').last();
        console.log(await latest.innerText());
        assert.ok(await latest.locator('.citation blockquote').count());
      }
    }
    await send(1);
    assert.deepEqual(requests[0], { question: draft + ' What about blocked drains?', history: [], cache: 'bypass' });
    assert.equal(await panel.count(), 0);
    await child.getByRole('link', { name: 'Chat home' }).click();
    await child.getByRole('link', { name: /My Auckland/ }).click();
    await input.fill('What signs of that should I look for?');
    await send(2);
    assert.equal(requests[1].cache, 'bypass');
    assert.deepEqual(requests[1].history?.map(m => m.question), [requests[0].question]);
    await post();
    await panel.getByRole('button', { name: /Missing documents/ }).click();
    await send(1);
    assert.deepEqual(requests[2].history, []);
    const previousChat = child.url();
    await input.fill('Unfinished question about the previous home');
    await post();
    await panel.waitFor();
    assert.equal(await input.inputValue(), 'Unfinished question about the previous home');
    await input.fill('');
    await input.fill('What should I ask about the garage at this home?');
    await send(1);
    assert.deepEqual(requests[3], {
      question: 'What should I ask about the garage at this home?', history: [], cache: 'bypass',
    });
    assert.notEqual(child.url(), previousChat);
    assert.equal(await child.locator('.turn').count(), 1);
    await child.getByRole('link', { name: 'New chat' }).click();
    await input.fill('A different viewing');
    await send(1);
    assert.deepEqual(requests[4], { question: 'A different viewing', history: [] });
    await child.goto(new URL('ask/', appURL).href);
    await child.locator('.panel-content').waitFor();
    await child.evaluate(data => {
      window.dispatchEvent(new MessageEvent('message', { data, source: window.parent, origin: location.origin }));
    }, fixture);
    assert.equal(await panel.count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Checked property handoff at ${width}px in ${engine.name()}.`);
  }
} finally {
  await browser.close();
}
