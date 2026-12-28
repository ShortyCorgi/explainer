import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let temp;
let port;
let origin;
let browser;
let worker;
let output;

async function unusedPort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

/** Starts the app and model stub locally, reusing the test storage across restarts. */
async function startWorker() {
  output = '';
  const child = spawn(process.execPath, [
    join(root, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--local', '--ip', '127.0.0.1',
    '--port', String(port), '--persist-to', join(temp, 'storage'), '--show-interactive-dev-session', 'false',
    '--config', join(temp, 'explainer.json'), '--config', join(temp, 'model.json')
  ], {
    cwd: root,
    env: {
      ...process.env,
      NO_COLOR: '1',
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_HIDE_BANNER: 'true',
      WRANGLER_LOG_PATH: join(temp, 'wrangler.log')
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  worker = child;
  const exited = once(child, 'exit');
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
    try {
      const response = await fetch(origin, { signal: AbortSignal.timeout(1_000) });
      if (response.ok && (await response.text()).includes('chat-form')) return;
    } catch {
      // The local runtime is still starting.
    }
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 100))]);
  }
  throw new Error(`Local Worker failed to start.\n${output}`);
}

async function stopWorker() {
  const child = worker;
  worker = undefined;
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  const forceStop = setTimeout(() => child.kill('SIGKILL'), 5_000);
  child.kill('SIGTERM');
  try {
    await exited;
  } finally {
    clearTimeout(forceStop);
  }
}

before(async () => {
  temp = await mkdtemp(join(tmpdir(), 'explainer-it-'));
  port = await unusedPort();
  origin = `http://127.0.0.1:${port}`;
  const config = JSON.parse(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
  const { ai, ...appConfig } = config;
  // Use the production entry point and storage configuration against a local model service.
  await writeFile(join(temp, 'explainer.json'), JSON.stringify({
    ...appConfig,
    main: resolve(root, appConfig.main),
    assets: { ...appConfig.assets, directory: resolve(root, appConfig.assets.directory) },
    services: [{ binding: ai.binding, service: 'explainer-test-model' }]
  }));
  await writeFile(join(temp, 'model.json'), JSON.stringify({
    name: 'explainer-test-model',
    main: join(root, 'test/fixtures/model.ts'),
    compatibility_date: config.compatibility_date
  }));

  browser = await chromium.launch({
    ...(process.env.EXPLAINER_BROWSER_CHANNEL ? { channel: process.env.EXPLAINER_BROWSER_CHANNEL } : {})
  });
  await startWorker();
}, { timeout: 30_000 });

after(async () => {
  try {
    await browser?.close();
  } finally {
    await stopWorker();
    if (temp) await rm(temp, { recursive: true, force: true });
  }
});

async function send(page, text, expected) {
  const input = page.getByRole('textbox', { name: 'Ask a question' });
  await input.fill(text);
  await input.press('Enter');
  await page.getByText(expected, { exact: true }).waitFor();
}

test('chat, quiz, and feedback survive refresh and Worker restart, with isolation between browser profiles', { timeout: 55_000 }, async () => {
  const context = await browser.newContext();
  const separateProfile = await browser.newContext();
  try {
    const page = await context.newPage();
    const home = await page.goto(origin);
    assert.match(home.headers()['content-security-policy'], /default-src 'self'/);
    await page.getByRole('button', { name: 'How do APIs work?' }).click();
    await page.getByText('An API is an agreed way for software to communicate.').waitFor();
    await send(page, 'quiz me', 'What does an API let software do?');
    await send(page, 'Software can communicate', 'Correct. An API lets software exchange information.');
    const transcript = await page.locator('#conversation .message p').allTextContents();
    assert.equal(transcript.length, 6);

    await page.reload();
    await page.getByText(transcript.at(-1), { exact: true }).waitFor();
    assert.deepEqual(await page.locator('#conversation .message p').allTextContents(), transcript);

    await stopWorker();
    await startWorker();
    await page.reload();
    await page.getByText(transcript.at(-1), { exact: true }).waitFor();
    assert.deepEqual(await page.locator('#conversation .message p').allTextContents(), transcript);

    const otherPage = await separateProfile.newPage();
    await otherPage.goto(origin);
    await otherPage.getByText('Hi! What would you like to understand today?').waitFor();
    const otherId = await otherPage.evaluate(() => crypto.randomUUID());
    assert.deepEqual(await (await fetch(`${origin}/api/history`, {
      headers: { 'X-Explainer-Session': otherId }
    })).json(), { history: [] });
  } finally {
    await context.close();
    await separateProfile.close();
  }
});

test('recovers a dropped response after commit while preserving the draft and displaying literal text', { timeout: 20_000 }, async () => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(origin);
    await page.route('**/api/chat', async (route) => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      await route.abort();
    }, { times: 1 });

    const input = page.getByRole('textbox', { name: 'Ask a question' });
    await input.fill('Literal text');
    await input.press('Enter');
    await page.getByText('Couldn’t confirm your reply. Reload history before sending again.').waitFor();
    assert.equal(await input.inputValue(), 'Literal text');
    assert.equal(await page.getByRole('button', { name: 'Send message' }).isDisabled(), true);

    await page.getByRole('button', { name: 'Reload history' }).click();
    await page.getByText('<b>plain text</b>', { exact: true }).waitFor();
    assert.equal(await page.locator('#conversation b').count(), 0);
    assert.equal(await page.locator('#conversation .message').count(), 2);
    assert.equal(await input.inputValue(), 'Literal text');
    assert.equal(await page.getByRole('button', { name: 'Send message' }).isEnabled(), true);
  } finally {
    await context.close();
  }
});

test('the Agents runtime rejects overlapping turns without overwriting the accepted reply', { timeout: 10_000 }, async () => {
  const sessionId = crypto.randomUUID();
  const callsBefore = output.split('test model invoked').length;
  const post = (message) => fetch(`${origin}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, message })
  });
  const first = post('Slow answer');
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline && output.split('test model invoked').length === callsBefore) {
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  assert.ok(output.split('test model invoked').length > callsBefore);
  assert.equal((await post('Second tab')).status, 409);
  assert.equal((await fetch(`${origin}/api/history`, {
    headers: { 'X-Explainer-Session': sessionId }
  })).status, 409);

  const response = await first;
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).history, [
    { role: 'user', content: 'Slow answer' },
    { role: 'assistant', content: 'One reply after a delay.' }
  ]);
});

test('the Worker rejects invalid or oversized input before calling its model binding', async () => {
  const callsBefore = output.split('test model invoked').length;
  const sessionId = crypto.randomUUID();
  const headers = { 'Content-Type': 'application/json' };
  const requests = [
    [400, '/api/chat', { method: 'POST', headers, body: '{' }],
    [400, '/api/chat', { method: 'POST', headers, body: JSON.stringify({ sessionId, message: ' ' }) }],
    [413, '/api/chat', { method: 'POST', headers, body: JSON.stringify({ sessionId, message: 'é'.repeat(2_100) }) }],
    [405, '/api/chat', {}],
    [400, '/api/history', {}],
    [405, '/api/history', { method: 'POST' }]
  ];

  for (const [status, path, options] of requests) {
    const response = await fetch(origin + path, options);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(typeof (await response.json()).error, 'string');
  }
  assert.equal(output.split('test model invoked').length, callsBefore);
});
