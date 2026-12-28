import { DurableObject } from "cloudflare:workers";

interface Env {
  AI: Ai;
  SESSIONS: DurableObjectNamespace<LearningSession>;
  ASSETS: Fetcher;
}

type ChatMessage = { role: "user" | "assistant"; content: string };

type ModelResult = { response?: string };

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_MESSAGE_LENGTH = 1_000;
const MAX_HISTORY_MESSAGES = 12;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/chat" && request.method === "POST") {
      if (Number(request.headers.get("content-length") ?? 0) > 4_096) {
        return Response.json({ error: "The request is too large." }, { status: 413 });
      }

      let body: unknown;
      try {
        const rawBody = await request.text();
        if (rawBody.length > 4_096) {
          return Response.json({ error: "The request is too large." }, { status: 413 });
        }
        body = JSON.parse(rawBody);
      } catch {
        return Response.json({ error: "Send a valid JSON request." }, { status: 400 });
      }

      if (!body || typeof body !== "object") {
        return Response.json({ error: "A chat message is required." }, { status: 400 });
      }

      const { sessionId, message } = body as Record<string, unknown>;
      if (typeof sessionId !== "string" || !/^[a-f0-9-]{36}$/i.test(sessionId)) {
        return Response.json({ error: "A valid session ID is required." }, { status: 400 });
      }
      if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE_LENGTH) {
        return Response.json({ error: `Enter a message of 1–${MAX_MESSAGE_LENGTH} characters.` }, { status: 400 });
      }

      const session = env.SESSIONS.getByName(sessionId);
      return session.fetch("https://session.local/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: message.trim() })
      });
    }

    if (url.pathname === "/api/chat" && request.method !== "OPTIONS") {
      return new Response("Method not allowed", { status: 405, headers: { Allow: "POST, OPTIONS" } });
    }

    return env.ASSETS.fetch(request);
  }
} satisfies ExportedHandler<Env>;

export class LearningSession extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    const body = await request.json<{ message?: unknown }>();
    if (typeof body.message !== "string") {
      return Response.json({ error: "A chat message is required." }, { status: 400 });
    }

    const history = (await this.ctx.storage.get<ChatMessage[]>("history")) ?? [];
    const messages: ChatMessage[] = [
      {
        role: "system",
        content: "You are Explainer, a friendly learning companion. Explain topics in plain language, use a short example, and keep the answer concise. If the learner asks to be quizzed, ask up to three questions. When they answer, give kind, specific feedback. Do not claim to remember anything outside the conversation history provided."
      },
      ...history.slice(-MAX_HISTORY_MESSAGES),
      { role: "user", content: body.message }
    ];

    try {
      const result = await this.env.AI.run(MODEL, { messages, max_tokens: 400 }) as ModelResult;
      const answer = result.response?.trim();
      if (!answer) {
        return Response.json({ error: "The model returned an empty answer. Please try again." }, { status: 502 });
      }

      const updatedHistory: ChatMessage[] = [
        ...history,
        { role: "user", content: body.message },
        { role: "assistant", content: answer }
      ].slice(-MAX_HISTORY_MESSAGES);
      await this.ctx.storage.put("history", updatedHistory);

      return Response.json({ answer, history: updatedHistory });
    } catch {
      return Response.json({ error: "I couldn’t get an answer just now. Please try again." }, { status: 502 });
    }
  }
}
