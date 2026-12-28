const form = document.querySelector('#chat-form');
const input = document.querySelector('#message-input');
const conversation = document.querySelector('#conversation');
const sendButton = document.querySelector('#send-button');
const suggestions = document.querySelectorAll('.suggestion');
const storageKey = 'explainer-session-id';

function getSessionId() {
  let sessionId = localStorage.getItem(storageKey);
  if (!sessionId) {
    sessionId = crypto.randomUUID();
    localStorage.setItem(storageKey, sessionId);
  }
  return sessionId;
}

function addMessage(role, text) {
  const message = document.createElement('div');
  message.className = `message ${role === 'assistant' ? 'assistant-message' : 'user-message'}`;
  if (role === 'assistant') {
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = 'e';
    message.append(avatar);
  }
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  message.append(paragraph);
  conversation.append(message);
  conversation.scrollTop = conversation.scrollHeight;
  return message;
}

async function sendMessage(text) {
  const message = text.trim();
  if (!message || sendButton.disabled) return;

  addMessage('user', message);
  input.value = '';
  sendButton.disabled = true;
  const pending = addMessage('assistant', 'Thinking through that…');

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: getSessionId(), message })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
    pending.querySelector('p').textContent = data.answer;
  } catch (error) {
    pending.querySelector('p').textContent = error.message || 'Could not connect. Please try again.';
  } finally {
    sendButton.disabled = false;
    input.focus();
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  sendMessage(input.value);
});

suggestions.forEach((button) => {
  button.addEventListener('click', () => sendMessage(button.textContent));
});

input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});
