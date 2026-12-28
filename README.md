# Explainer

Explainer is an AI study companion built on Cloudflare. Ask it to explain a topic in plain language, then type “quiz me” to practice what you learned. It gives feedback on your answers and remembers recent messages so you can ask follow-up questions.

## How it works

- A browser chat page sends messages to a Cloudflare Worker.
- A Durable Object coordinates each session and saves its recent conversation.
- Llama 3.3 on Workers AI writes explanations, quiz questions, and feedback.

## Run locally

With Node.js, npm, and a Cloudflare account, run:

```sh
npm install
npx wrangler login
npm run dev
```

Open the local URL Wrangler prints. Workers AI runs on Cloudflare during local development.

See [PROMPT_HISTORY.md](PROMPT_HISTORY.md) for the prompts used to build the project.

See [the functional and design specification](docs/FSDS.md) for the proposed Cloudflare Agents design and deployment steps.
