# Explainer

Explainer is a small learning companion: ask about a topic, get a plain-language explanation, and ask for a quick quiz. It keeps a short conversation history for each browser session.

## How it works

- `public/` is a lightweight chat interface served as a Cloudflare Worker static asset.
- `src/index.ts` validates chat requests and routes each browser session to its Durable Object.
- `LearningSession` coordinates model calls to Workers AI and stores recent messages in Durable Object storage.
- The model is `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.

This covers the assignment’s LLM, coordination, user input, and state requirements with a small architecture. The Worker coordinates the request; the Durable Object gives each session a persistent place for its recent context.

## Run locally

Requirements: Node.js 20 or newer, npm, and a Cloudflare account with Workers AI enabled.

```sh
npm install
npx wrangler login
npm run dev
```

Open the local URL printed by Wrangler. Local development uses Wrangler’s local Durable Object and Workers AI support. If your account requires a local AI binding, run `npx wrangler types` and follow Wrangler’s prompt to enable the local binding.

## Deploy

```sh
npm run deploy
```

Wrangler may ask you to authenticate or configure the account before the first deployment. Local development uses a remote Workers AI binding, so model inference runs on Cloudflare and uses your account’s Workers AI allowance. No API key is stored in this repository.

## Project status

This is an initial starter implementation. The chat flow and session persistence are in place; run it with Cloudflare credentials to confirm the account-specific Workers AI setup before sharing a live demo.

## Prompt history

See [PROMPT_HISTORY.md](PROMPT_HISTORY.md) for the assignment prompt and project prompts used to shape this starter.
