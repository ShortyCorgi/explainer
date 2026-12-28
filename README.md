# Explainer

Explainer is an AI study companion on Cloudflare. Ask for a plain-language explanation, type “quiz me” to practise, then answer in chat for feedback. Explainer restores your last six exchanges when you return in the same browser.

A Cloudflare Worker serves the chat and routes each message to a session. The session uses the Cloudflare Agents SDK and Durable Object storage, and Llama 3.3 on Workers AI generates replies.

## Run locally

Use Node.js 22.18 or newer and a Cloudflare account with Workers AI.

```sh
npm ci
npx wrangler login
npm run dev
```

Open the URL Wrangler prints. Local development uses your Cloudflare account for model calls.

## Test

```sh
npx playwright install chromium
npm test
npm run typecheck
npm run deploy -- --dry-run
```

The module, component, and integration tests run without a Cloudflare login. The browser tests run the Worker and Durable Object locally with a fake model. To use an installed Chrome instead, set `EXPLAINER_BROWSER_CHANNEL=chrome`.

## Deploy from GitHub

1. Open [Cloudflare Agents](https://agents.cloudflare.com/) and select **Get Started**.
2. In **Workers & Pages**, choose **Create application**, select GitHub, and import `ShortyCorgi/explainer`.
3. Use the repository root, branch `main`, and Worker name `explainer`. Leave the build command empty and keep the default deploy command, `npx wrangler deploy`.
4. Open the HTTPS URL from Cloudflare and try an explanation, a quiz, an answer, and a refresh.

Use a restricted demo with example topics. The chat uses a browser session ID and does not implement accounts or request limits.

[Code guide](docs/CODE_GUIDE.md) · [Functional and design specification](docs/FSDS.md) · [Prompt history](PROMPT_HISTORY.md)
