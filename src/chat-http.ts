/** Request validation and JSON responses shared by the chat routes. */

const MAX_BODY_BYTES = 4_096;
const MAX_MESSAGE_LENGTH = 1_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Prevents browsers and intermediaries from caching chat responses. */
export function chatJson(data: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Cache-Control", "no-store");
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  return Response.json(data, { status, headers: responseHeaders });
}

export function chatError(status: number, error: string, headers?: HeadersInit): Response {
  return chatJson({ error }, status, headers);
}

export function isSessionId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export const invalidSession = () => chatError(400, "A valid session ID is required.");
export const unavailable = () => chatError(503, "Chat history is unavailable right now. Please try again.");

/**
 * Reads a chat message and trims it after validation. Returns an HTTP error
 * response if the body or its fields fail validation.
 */
export async function readChatRequest(request: Request): Promise<{ sessionId: string; message: string } | Response> {
  const tooLarge = () => chatError(413, "The request is too large.");
  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) return tooLarge();

  const contentType = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json" || !request.body) {
    return chatError(400, "Send a valid JSON request.");
  }

  // Enforce the byte limit while reading. The Content-Length header can be absent,
  // and the message length in characters is a separate limit.
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  let body: unknown;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > bytes.length) {
        void reader.cancel().catch(() => {});
        return tooLarge();
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
  } catch {
    return chatError(400, "Send a valid JSON request.");
  } finally {
    reader.releaseLock();
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return chatError(400, "A chat message is required.");
  }

  const { sessionId, message } = body as Record<string, unknown>;
  if (!isSessionId(sessionId)) return invalidSession();
  if (typeof message !== "string" || message.length > MAX_MESSAGE_LENGTH || !message.trim()) {
    return chatError(400, "Enter a message of 1–1,000 characters.");
  }

  return { sessionId, message: message.trim() };
}
