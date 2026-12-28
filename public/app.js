/** Manages the chat page, including saved history, pending replies, and recovery. */

const form = document.querySelector('#chat-form');
const input = document.querySelector('#message-input');
const conversation = document.querySelector('#conversation');
const greeting = conversation.firstElementChild;
const sendButton = document.querySelector('#send-button');
const suggestions = document.querySelectorAll('.suggestion');
const status = document.querySelector('#chat-status');
const reloadButton = document.querySelector('#reload-history');
const storageKey = 'explainer-session-id';

let sessionId;
let working = false;
// Block another send until we can show the saved transcript after an uncertain result.
let needsHistory = false;

function updateControls() {
  const blocked = working || needsHistory;
  input.disabled = blocked;
  sendButton.disabled = blocked;
  suggestions.forEach((button) => { button.disabled = blocked; });
  reloadButton.disabled = working;
}

function showStatus(message = '', offerReload = false) {
  status.textContent = message;
  reloadButton.hidden = !offerReload;
}

/** Renders learner and model messages as plain text, even if they contain HTML. */
function messageElement({ role, content }) {
  const message = document.createElement('div');
  message.className = role === 'assistant' ? 'message assistant-message' : 'message user-message';
  if (role === 'assistant') {
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = 'e';
    message.append(avatar);
  }
  const paragraph = document.createElement('p');
  paragraph.textContent = content;
  message.append(paragraph);
  return message;
}

/** Replaces the visible transcript with the saved version returned by the Worker. */
function renderHistory(history) {
  conversation.replaceChildren(...(history.length ? history.map(messageElement) : [greeting]));
  conversation.scrollTop = conversation.scrollHeight;
}

/** Applies a 30-second browser deadline. A timeout can leave the server outcome unknown. */
async function chatRequest(path, options) {
  const response = await fetch(path, { ...options, signal: AbortSignal.timeout(30_000) });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}

/** Restores the transcript on page load or before the learner retries a send. */
async function loadHistory() {
  if (working) return;
  working = true;
  updateControls();
  showStatus('Loading saved messages…');

  try {
    const { history } = await chatRequest('/api/history', {
      headers: { 'X-Explainer-Session': sessionId }
    });
    renderHistory(history);
    needsHistory = false;
    showStatus(input.value.trim() ? 'History loaded. Check whether your message was saved before sending it again.' : '');
  } catch (error) {
    needsHistory = true;
    showStatus(error.status === 409 ? error.message : 'Couldn’t load saved messages. Try reloading history.', true);
  } finally {
    working = false;
    updateControls();
  }
}

/** Keeps the draft in the composer until the server confirms the saved exchange. */
async function sendMessage(text) {
  const message = text.trim();
  if (!message || working || needsHistory) return;

  input.value = text;
  working = true;
  updateControls();
  showStatus('Waiting for a reply…');

  try {
    if (!sessionId) {
      sessionId = localStorage.getItem(storageKey) || crypto.randomUUID();
      localStorage.setItem(storageKey, sessionId);
    }
  } catch {
    sessionId = undefined;
    showStatus('Explainer needs browser storage to save your chat. Enable site storage and try again.');
    working = false;
    updateControls();
    input.focus();
    return;
  }

  try {
    const { history } = await chatRequest('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, message })
    });
    renderHistory(history);
    input.value = '';
    showStatus();
  } catch (error) {
    // These responses mean the exchange did not save. For a lost response or
    // a busy session, load the transcript before letting the learner send again.
    if ([400, 413, 502].includes(error.status)) {
      showStatus(error.message);
    } else {
      needsHistory = true;
      showStatus(error.status === 409 ? error.message : 'Couldn’t confirm your reply. Reload history before sending again.', true);
    }
  } finally {
    working = false;
    updateControls();
    (needsHistory ? reloadButton : input).focus();
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void sendMessage(input.value);
});

suggestions.forEach((button) => {
  button.addEventListener('click', () => { void sendMessage(button.textContent); });
});

input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    form.requestSubmit();
  }
});

reloadButton.addEventListener('click', async () => {
  await loadHistory();
  (needsHistory ? reloadButton : input).focus();
});

try {
  sessionId = localStorage.getItem(storageKey);
} catch {
  // Sending a message will show how to recover if site storage is still unavailable.
}

if (sessionId) {
  void loadHistory();
} else {
  updateControls();
}
