import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createChatServer } from '../server.mjs';
import { PIXEL_PNG } from './helpers.mjs';

const output = fileURLToPath(new URL('../test-results/', import.meta.url));
await mkdir(output, { recursive: true });
const started = performance.now();
const report = { format: 'lita-web-chat-browser/1', recordedAt: new Date().toISOString(), passed: false,
  runtime: process.version, checks: [], screenshots: [], pageErrors: [], frames: {} };
const pages = [];
let app, browser;

function observe(page, name) {
  pages.push({ page, name }); report.frames[name] = [];
  page.on('pageerror', error => report.pageErrors.push({ page: name, message: error.message }));
  page.on('websocket', socket => {
    for (const [event, direction] of [['framesent', 'client'], ['framereceived', 'server']]) {
      socket.on(event, frame => {
        try {
          const value = JSON.parse(typeof frame.payload === 'string' ? frame.payload : frame.payload.toString('utf8'));
          const branch = value.select?.branches?.[0];
          // Keep the receipt useful without persisting JWTs, personal messages, or avatar bytes.
          report.frames[name].push({ direction, op: value.op, requestId: value.requestId,
            ...(branch ? { api: branch.api, method: branch.method } : {}) });
        } catch { report.pageErrors.push({ page: name, message: 'A WebSocket frame was not named JSON' }); }
      });
    }
  });
}

async function join(page, name, room = 'browser-room') {
  const url = new URL(app.url); url.searchParams.set('room', room);
  await page.goto(url.href);
  assert.equal(await page.getByTestId('room').inputValue(), room, 'a shared room URL pre-fills the login form');
  await page.getByTestId('name').fill(name);
  await page.getByTestId('room').fill(room);
  await page.getByTestId('demoReplies').uncheck();
  await page.getByTestId('join').click();
  await page.getByTestId('composer').waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const composer = document.querySelector('[data-testid="composer"]');
    return composer && !composer.disabled;
  });
}

async function received(page, text) {
  await page.getByTestId('messages').getByText(text, { exact: true }).first().waitFor({ state: 'visible' });
}

async function noOverflow(page, label) {
  const measured = await page.evaluate(() => ({ viewport: window.innerWidth,
    document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  assert(measured.document <= measured.viewport + 1 && measured.body <= measured.viewport + 1,
    `${label} has horizontal overflow: ${JSON.stringify(measured)}`);
  report.checks.push(label);
}

async function screenshot(page, name) {
  await page.screenshot({ path: `${output}/${name}.png`, fullPage: true });
  report.screenshots.push(`${name}.png`);
}

try {
  app = await createChatServer({ port: 0, host: '127.0.0.1', demoDelayMs: 10, tokenTtlSeconds: 3600 });
  let launch = { headless: true };
  if (process.env.LITA_CHROMIUM_EXECUTABLE) {
    launch.executablePath = process.env.LITA_CHROMIUM_EXECUTABLE;
    report.binarySource = 'explicit-executable';
  } else if (process.platform === 'linux') {
    const { default: bundled } = await import('@sparticuz/chromium');
    launch = { ...launch, executablePath: await bundled.executablePath(), args: bundled.args };
    report.binarySource = 'npm:@sparticuz/chromium';
  } else report.binarySource = 'playwright-managed';
  browser = await chromium.launch(launch);
  report.browserVersion = browser.version();
  const alice = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); observe(alice, 'alice');
  const bob = await browser.newPage({ viewport: { width: 1280, height: 900 } }); observe(bob, 'bob');
  for (const page of [alice, bob]) page.setDefaultTimeout(10000);
  await join(alice, 'Alice Browser');
  await join(bob, 'Bob Browser');
  report.checks.push('two independent pages authenticate and join the same room');

  const greeting = 'Hello Bob — Привет 🧀';
  await alice.getByTestId('composer').fill(greeting);
  await alice.getByTestId('composer').press('Enter');
  await received(alice, greeting); await received(bob, greeting);
  assert.equal(await alice.getByTestId('composer').inputValue(), '');
  report.checks.push('Enter sends a message and both participants receive the server stream');

  const unsafe = '<img src=x onerror="globalThis.chatInjected=1"><script>globalThis.chatInjected=2</script>';
  await bob.getByTestId('composer').fill(unsafe);
  await bob.getByTestId('send').click();
  await received(alice, unsafe); await received(bob, unsafe);
  for (const page of [alice, bob]) {
    const safety = await page.evaluate(() => ({ injected: globalThis.chatInjected ?? null,
      elements: document.querySelector('[data-testid="messages"]').querySelectorAll('script,img[src="x"]').length }));
    assert.deepEqual(safety, { injected: null, elements: 0 });
  }
  report.checks.push('HTML and script-looking content is rendered as literal text');

  await alice.getByTestId('profile-edit').click();
  const bio = 'Researches <b>safe text</b>';
  await alice.getByTestId('profile-bio').fill(bio);
  await alice.getByTestId('profile-location').fill('Moscow');
  await alice.getByTestId('profile-avatar').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: PIXEL_PNG });
  await alice.waitForFunction(() => {
    const image = document.querySelector('[data-testid="profile-avatar-preview"] img, img[data-testid="profile-avatar-preview"]');
    return image && image.src.startsWith('data:image/') && image.complete && image.naturalWidth > 0;
  });
  await alice.getByTestId('profile-save').click();
  await alice.getByTestId('profile-save').waitFor({ state: 'hidden' });
  const afterProfile = 'A message with my updated profile';
  await alice.getByTestId('composer').fill(afterProfile);
  await alice.getByTestId('send').click();
  await received(bob, afterProfile);
  await bob.getByTestId('messages').getByText('Alice Browser', { exact: true }).last().click();
  await bob.getByTestId('profile-view-bio').waitFor({ state: 'visible' });
  assert.equal(await bob.getByTestId('profile-view-bio').textContent(), bio);
  assert.equal(await bob.getByTestId('profile-view-location').textContent(), 'Moscow');
  await bob.waitForFunction(() => {
    const image = document.querySelector('[data-testid="profile-view-name"]')?.closest('dialog')?.querySelector('img');
    return image && image.src.startsWith('data:image/jpeg') && image.complete && image.naturalWidth > 0;
  });
  assert.equal(await bob.locator('dialog b').count(), 0, 'profile bio remains text');
  await screenshot(bob, 'profile');
  await bob.keyboard.press('Escape');
  report.checks.push('avatar upload and profile edit travel through Lita and appear for another participant');
  await noOverflow(alice, 'desktop chat has no horizontal overflow');
  await screenshot(alice, 'desktop');

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1 });
  observe(mobile, 'mobile'); mobile.setDefaultTimeout(10000);
  await join(mobile, 'Mobile Browser');
  const longMessage = 'mobile-' + 'x'.repeat(220);
  await mobile.getByTestId('composer').fill(longMessage);
  await mobile.getByTestId('composer').press('Enter');
  await received(mobile, longMessage); await received(alice, longMessage);
  await noOverflow(mobile, '390px mobile chat wraps a long unbroken message');
  await screenshot(mobile, 'mobile');
  await mobile.getByTestId('profile-edit').click();
  await noOverflow(mobile, '390px mobile profile editor has no horizontal overflow');
  await mobile.keyboard.press('Escape');

  for (const { page, name } of pages) {
    await page.getByTestId('leave').click();
    await page.getByTestId('join').waitFor({ state: 'visible' });
    const frames = report.frames[name];
    const operationId = frames.find(frame => frame.direction === 'client' && frame.api === 'Chat' && frame.method === 'join')?.requestId;
    assert(operationId, `${name} opened a Chat.join operation`);
    assert(frames.some(frame => frame.direction === 'client' && frame.op === 35), `${name} sent input_end`);
    assert(frames.some(frame => frame.direction === 'server' && frame.op === 20), `${name} received stream_end`);
    assert(frames.some(frame => frame.direction === 'server' && frame.op === 21 && frame.requestId === operationId), `${name} received chat complete`);
    assert(!frames.some(frame => frame.op === 26 || frame.op === 27), `${name} has no ACK/NACK frames`);
  }
  assert(report.frames.alice.some(frame => frame.api === 'Profile' && frame.method === 'save'));
  assert(report.frames.alice.some(frame => frame.api === 'Profile' && frame.method === 'me'));
  report.checks.push('profile methods use the Lita socket and every page leaves through input_end/stream_end/complete without ACK/NACK');
  assert.deepEqual(report.pageErrors, []);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  for (const { page, name } of pages) {
    if (!page.isClosed()) await screenshot(page, `${name}-failure`).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (app) await app.close();
  report.durationMs = Math.round(performance.now() - started);
  await writeFile(`${output}/browser.json`, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, durationMs: report.durationMs,
    report: `${output}/browser.json`, screenshots: report.screenshots, ...(report.error ? { error: report.error } : {}) }));
}
