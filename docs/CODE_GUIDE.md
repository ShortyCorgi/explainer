# Explainer code guide

Start with [the Worker entry point](../src/index.ts), then follow a message from the browser to the model and back.

## Where to look

| If you want to understand… | Start here |
| --- | --- |
| What appears on the page | [`public/index.html`](../public/index.html) has the chat form and message area. [`public/styles.css`](../public/styles.css) handles layout and appearance. |
| Sending, loading, and retrying messages | [`public/app.js`](../public/app.js) connects the form to the API and displays the saved transcript. |
| Which requests go where | [`src/index.ts`](../src/index.ts) serves the page and forwards chat requests to the right session. [`src/chat-http.ts`](../src/chat-http.ts) checks incoming requests and builds JSON responses. |
| How a reply is generated and saved | [`src/chat-session.ts`](../src/chat-session.ts) builds the model prompt, limits history, and saves each exchange. `LearningSession` in [`src/index.ts`](../src/index.ts) connects that logic to Cloudflare. |
| How Cloudflare finds the app and its resources | [`wrangler.jsonc`](../wrangler.jsonc) names the Worker and connects the static files, Workers AI, and Durable Object storage. |

## Follow one chat message

1. **The browser sends.** `sendMessage()` sends the draft and session ID to `POST /api/chat`. The UI shows a waiting message and keeps the draft in the composer.
2. **The Worker checks and routes.** `readChatRequest()` checks the JSON, body size, session ID, and message length. The Worker uses the ID to find the right `LearningSession` Durable Object.
3. **The session calls the model.** The Cloudflare Agents SDK passes the request to `LearningSession.onRequest()`, which calls `ChatSession.send()`. The model receives the tutor instructions, saved messages, and the new message.
4. **The session saves and replies.** A successful turn writes the question and reply together, keeping the last six exchanges. Only then does the browser replace the transcript and clear the draft.

## Refreshing and retrying

The browser stores the session ID in local storage. The transcript stays in the Durable Object under the key `history`. Each message contains a `role` and `content`. Opening the page with a saved ID calls `GET /api/history` to load the transcript without calling the model.

A session accepts one turn at a time. An overlapping send returns `409`. An empty or failed model reply returns `502` and leaves the transcript unchanged. If the browser loses the response, the turn may already have been saved. **Reload history** shows what the server kept so the learner can decide whether to resend.

## Where the tests fit

- [MUT](../test/mut.test.mjs) checks request limits, validation, and history trimming.
- [CUT](../test/cut.test.mjs) checks how chat logic handles overlapping sends, model failures, and storage failures.
- [IT](../test/it.test.mjs) runs a browser against the real Worker and Durable Object code locally. It swaps in a [fake model](../test/fixtures/model.ts) so the suite needs no Cloudflare login.

See the [FSDS](FSDS.md) for the full API contracts and deployment steps.
