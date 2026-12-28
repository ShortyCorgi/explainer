/** Public HTTP routes and the adapter between ChatSession and Cloudflare. */

import { Lifecycle } from "agents/lifecycle";
import { DurableObject } from "cloudflare:workers";
import { chatError, invalidSession, isSessionId, readChatRequest, unavailable } from "./chat-http.ts";
import { ChatSession, type ChatMessage } from "./chat-session.ts";

/** Resource bindings declared in wrangler.jsonc. */
interface Env {
  AI: Ai;
  SESSIONS: DurableObjectNamespace<LearningSession>;
  ASSETS: Fetcher;
}

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

/**
 * Finds the Durable Object for this browser session and forwards the validated request.
 * The session.local URL reaches the object through its binding, without a public route.
 */
async function callSession(env: Env, sessionId: string, request: Request): Promise<Response> {
  try {
    const response = await env.SESSIONS.getByName(sessionId).fetch(request);
    return response.status === 500 ? unavailable() : response;
  } catch {
    return unavailable();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/chat") {
      if (request.method !== "POST") {
        return chatError(405, "Use POST to send a chat message.", { Allow: "POST" });
      }

      const data = await readChatRequest(request);
      if (data instanceof Response) return data;
      return callSession(env, data.sessionId, new Request("https://session.local/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: data.message })
      }));
    }

    if (pathname === "/api/history") {
      if (request.method !== "GET") {
        return chatError(405, "Use GET to load chat history.", { Allow: "GET" });
      }

      const sessionId = request.headers.get("X-Explainer-Session");
      if (!isSessionId(sessionId)) return invalidSession();
      return callSession(env, sessionId, new Request("https://session.local/history"));
    }

    return env.ASSETS.fetch(request);
  }
} satisfies ExportedHandler<Env>;

/**
 * Cloudflare creates one instance per session ID. The Agents SDK calls onRequest,
 * and ChatSession handles the turn using this object's storage and Workers AI.
 */
export class LearningSession extends DurableObject<Env> {
  readonly lifecycle = Lifecycle.install(this);

  private readonly session = new ChatSession(
    {
      read: () => this.ctx.storage.get<ChatMessage[]>("history"),
      save: (history) => this.ctx.storage.put("history", history)
    },
    (messages) => this.env.AI.run(MODEL, { messages, max_tokens: 400 })
  );

  /** Dispatches requests from the Worker after it checks the method and input. */
  async onRequest(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/history") return this.session.history();
    if (pathname === "/chat") {
      const { message } = await request.json<{ message: string }>();
      return this.session.send(message);
    }
    return chatError(404, "Session route not found.");
  }
}
