# Explainer functional and design specification

**Implemented.** Explainer uses the Cloudflare Agents SDK, restores saved messages after a refresh, and helps learners recover from failed sends. The automated checks and deployment dry run pass. Live deployment and model behavior still need verification in a signed-in Cloudflare account.

## What the app does

A learner asks a question and gets a short explanation with an example. They can type “quiz me” to get up to three questions on the topic, then submit their answers for feedback. Chat works with the keyboard and shows when a reply is pending or a request fails.

Reopening the app in the same browser profile restores the last six exchanges, with one user message and one reply per exchange. A different profile starts a new chat. This version is a text chat demo. Accounts, voice, and saved quiz scores are outside its scope.

## Software architecture

**Chat page → Cloudflare Worker → LearningSession → Workers AI**

| Module | What it does |
| --- | --- |
| **Chat page** (`public/`) | Displays messages, sends requests, and reloads saved history when the page opens. It keeps a random session ID in the browser and preserves the learner’s draft if sending fails. |
| **Worker** (`src/index.ts`) | Serves the page, checks requests, and uses the session ID to find the right `LearningSession`. The browser only talks to this Worker. |
| **LearningSession** (a Durable Object in `src/index.ts`) | Owns the history for one session. The logic in `src/chat-session.ts` reads saved messages, asks the model for a reply, then saves the question and reply together. It uses the Cloudflare Agents SDK Lifecycle to handle requests through `onRequest()`. [Agents SDK guide](https://developers.cloudflare.com/agents/getting-started/add-to-existing-project/) |
| **Workers AI** | Runs Llama 3.3. Each accepted send makes one model call with the tutor instructions, recent messages, and the new message. Replies are capped at 400 tokens. [Model reference](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/) |

The same steps handle explanations, quizzes, and feedback. Each turn runs in a single HTTP request. The Durable Object already provides storage, so the app can use one Cloudflare Worker for the whole demo.

## Chat APIs

| Route | Input | Success response |
| --- | --- | --- |
| `POST /api/chat` | JSON with `sessionId` and `message`. The ID must be a UUID and the message must contain 1–1,000 characters and have some non-whitespace text. The body limit is 4,096 bytes. | `{ answer, history }` after both messages are saved. |
| `GET /api/history` | Session ID in the `X-Explainer-Session` header. | `{ history }`, with an empty list for a fresh session. This route makes no model call. |

Errors return JSON with an `error` message. Use `400` for invalid input, `405` for an unsupported method, `409` while the session is processing a turn, `413` for an oversized body, `502` for a failed or empty model reply, and `503` if session storage is unavailable. Both routes use `Cache-Control: no-store`. The browser displays reply text as plain text.

## Data and recovery

- **In the browser** · The session ID is a random UUID stored in local storage. It stays out of URLs and logs. Clearing browser storage starts a new session. The previous transcript stays on the server until removed.
- **In Cloudflare** · Each session stores one ordered list named `history`. Each entry has a `role` of `user` or `assistant` and a `content` string. After a successful send, keep the latest six exchanges. The list survives restarts. The session ID grants access to the transcript, so use example topics for the demo.

A session handles one send at a time. If two tabs send together, the second gets a busy response and keeps its draft. A model failure or empty reply leaves the saved history unchanged. The app confirms a reply only after the save succeeds.

If the browser loses the response or waits more than 30 seconds, it keeps the draft and offers to reload history before resending. The server may still finish the original request. History reports busy until that work finishes, then shows whether the exchange was saved. The learner can try again manually if needed.

## Test coverage

| Level | Coverage |
| --- | --- |
| **MUT** · Module unit tests | Check missing or invalid session IDs, blank messages, and both sides of the message and body limits. Check that adding an exchange preserves message order and drops the oldest pair when history is full. |
| **CUT** · Component unit tests | Exercise the `ChatSession` logic with a fake model and storage failures. Check that a good reply saves one pair, a failed or empty reply saves nothing, a failed write returns an error, and overlapping sends cannot overwrite history. |
| **IT** · Integration tests | Run the browser, Worker, and Durable Object together. Check that refresh and restart restore the transcript, a different browser profile starts empty, and a dropped response can be recovered from saved history. Check that invalid requests do not reach Workers AI and that HTML-like text displays literally. |
| **Live demo check** | Deploy from GitHub. Open the HTTPS chat, ask “How do APIs work?”, request a quiz, submit an answer, and refresh. Confirm the real model gives relevant feedback and the transcript returns. |

Run `npm test` after installing the test browser. The latest local run passed 5 MUT, 4 CUT, and 4 IT checks. Integration tests use Chrome and Cloudflare’s local runtime with a fake model. The live demo check still requires a signed-in Cloudflare account.

## Deploy to Cloudflare

The repository includes the Agents SDK, npm lockfile, and Wrangler configuration. It keeps the existing Durable Object class, binding, and history format.

1. Open [Cloudflare Agents](https://agents.cloudflare.com/) and select **Get Started**. In **Workers & Pages**, import `ShortyCorgi/explainer` from GitHub. Use `main`, the repository root, and the Worker name `explainer`.
2. Use the default deploy command, `npx wrangler deploy`. Open the resulting `workers.dev` link and run the live demo check. The Cloudflare account needs access to Workers AI and permission to connect the GitHub repo. [Workers Builds guide](https://developers.cloudflare.com/workers/ci-cd/builds/)

If a release fails, redeploy the last working version with the same bindings and confirm existing history still loads. Keep the demo restricted while deciding on request limits, a usage budget, and how long to retain transcripts for a public release.
