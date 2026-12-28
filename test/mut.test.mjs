import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readChatRequest } from '../src/chat-http.ts';
import { appendExchange } from '../src/chat-session.ts';

const sessionId = '04eb16a0-33d7-42bb-ae50-7f6ed566fb58';
const json = { 'Content-Type': 'application/json' };

function request(body, headers = json) {
  return new Request('https://explainer.test/api/chat', { method: 'POST', headers, body });
}

function chat(message, id = sessionId) {
  return request(JSON.stringify({ sessionId: id, message }));
}

test('rejects missing and malformed session IDs and chat bodies', async () => {
  const badRequests = [
    request(JSON.stringify({ message: 'Hello' })),
    chat('Hello', 'a'.repeat(36)),
    chat('Hello', sessionId.replace('ae50', '0e50')),
    request('{"message":'),
    request('[]'),
    request(JSON.stringify({ sessionId, message: 'Hello' }), {})
  ];
  for (const badRequest of badRequests) {
    const result = await readChatRequest(badRequest);
    assert.equal(result.status, 400);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(typeof (await result.json()).error, 'string');
  }
});

test('accepts 1 and 1,000 characters, rejects blank and overlength messages, and trims accepted input', async () => {
  assert.deepEqual(await readChatRequest(chat('a')), { sessionId, message: 'a' });
  const max = 'é'.repeat(1_000);
  assert.deepEqual(await readChatRequest(chat(max)), { sessionId, message: max });
  assert.deepEqual(await readChatRequest(chat('  Hello  ')), { sessionId, message: 'Hello' });
  for (const message of ['', ' \n ', 'a'.repeat(1_001), false]) {
    assert.equal((await readChatRequest(chat(message))).status, 400);
  }
});

test('enforces the byte limit both with and without Content-Length', async () => {
  const payload = JSON.stringify({ sessionId, message: 'Hello' }).padEnd(4_096, ' ');
  assert.deepEqual(await readChatRequest(request(payload)), { sessionId, message: 'Hello' });
  assert.equal((await readChatRequest(request(payload + ' '))).status, 413);
  assert.equal((await readChatRequest(request(payload, { ...json, 'Content-Length': '4097' }))).status, 413);

  const oversizedUtf8 = JSON.stringify({ sessionId, message: 'Hello', padding: 'é'.repeat(2_100) });
  assert.ok(oversizedUtf8.length < 4_096);
  assert.equal((await readChatRequest(request(oversizedUtf8))).status, 413);
});

test('stops reading a streaming request once it exceeds the byte limit', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(4_097)); },
    cancel() { cancelled = true; }
  });
  const result = await readChatRequest(new Request('https://explainer.test/api/chat', {
    method: 'POST', headers: json, body, duplex: 'half'
  }));
  assert.equal(result.status, 413);
  assert.equal(cancelled, true);
});

test('keeps six complete exchanges in order without changing the input list', () => {
  const initial = Array.from({ length: 6 }, (_, index) => [
    { role: 'user', content: `question ${index}` },
    { role: 'assistant', content: `answer ${index}` }
  ]).flat();
  assert.deepEqual(appendExchange(initial, 'new question', 'new answer'), [
    ...initial.slice(2),
    { role: 'user', content: 'new question' },
    { role: 'assistant', content: 'new answer' }
  ]);
  assert.equal(initial[0].content, 'question 0');
});
