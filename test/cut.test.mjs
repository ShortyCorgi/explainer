import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChatSession } from '../src/chat-session.ts';

const previous = [
  { role: 'user', content: 'What is an API?' },
  { role: 'assistant', content: 'An API is an agreed way for software to communicate.' }
];
const pair = [
  { role: 'user', content: 'quiz me' },
  { role: 'assistant', content: 'What does an API let software do?' }
];

function fixture(generate) {
  let saved = previous;
  return {
    storage: {
      read: async () => saved,
      save: async (history) => { saved = history; }
    },
    get saved() { return saved; },
    generate
  };
}

test('uses saved context and confirms the reply only after the pair has been saved', async () => {
  const saveStarted = Promise.withResolvers();
  const releaseSave = Promise.withResolvers();
  const store = fixture(async (messages) => {
    assert.equal(messages[0].role, 'system');
    assert.deepEqual(messages.slice(1), [...previous, pair[0]]);
    return { response: `  ${pair[1].content}  ` };
  });
  const save = store.storage.save;
  store.storage.save = async (history) => {
    saveStarted.resolve();
    await releaseSave.promise;
    await save(history);
  };

  const session = new ChatSession(store.storage, store.generate);
  const send = session.send(pair[0].content);
  await saveStarted.promise;
  assert.equal((await session.history()).status, 409);
  assert.deepEqual(store.saved, previous);
  releaseSave.resolve();

  const response = await send;
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { answer: pair[1].content, history: [...previous, ...pair] });
  assert.deepEqual(store.saved, [...previous, ...pair]);
});

test('failed, empty, and malformed model replies never change saved history', async () => {
  const failedModel = async () => { throw new Error('injected private model failure'); };
  for (const generate of [failedModel, async () => ({ response: '  ' }), async () => ({ response: 42 }), async () => null]) {
    const store = fixture(generate);
    const session = new ChatSession(store.storage, store.generate);
    const response = await session.send('quiz me');
    assert.equal(response.status, 502);
    assert.doesNotMatch(await response.text(), /private model failure/);
    assert.deepEqual(await (await session.history()).json(), { history: previous });
  }
});

test('a failed read makes no model call and a failed write does not confirm a turn', async () => {
  let calls = 0;
  const store = fixture(async () => {
    calls++;
    return { response: pair[1].content };
  });
  const read = store.storage.read;
  const save = store.storage.save;
  const session = new ChatSession(store.storage, store.generate);
  const fail = async () => { throw new Error('injected private storage failure'); };

  store.storage.read = fail;
  assert.equal((await session.send('quiz me')).status, 503);
  assert.equal((await session.history()).status, 503);
  assert.equal(calls, 0);

  store.storage.read = read;
  store.storage.save = fail;
  const response = await session.send('quiz me');
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private storage failure/);
  assert.deepEqual(store.saved, previous);

  store.storage.save = save;
  assert.equal((await session.send('quiz me')).status, 200);
  assert.equal(calls, 2);
});

test('an overlapping send cannot run the model or overwrite the first exchange', async () => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let calls = 0;
  const store = fixture(async () => {
    calls++;
    started.resolve();
    await release.promise;
    return { response: pair[1].content };
  });
  const session = new ChatSession(store.storage, store.generate);

  const first = session.send(pair[0].content);
  await started.promise;
  assert.equal((await session.send('second tab')).status, 409);
  assert.equal((await session.history()).status, 409);
  assert.equal(calls, 1);
  release.resolve();

  assert.equal((await first).status, 200);
  assert.deepEqual(await (await session.history()).json(), { history: [...previous, ...pair] });
});
