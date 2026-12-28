import { chatError, chatJson, unavailable } from "./chat-http.ts";

/** One saved message in the transcript, also sent back to the browser. */
export type ChatMessage = { role: "user" | "assistant"; content: string };
type ModelMessage = ChatMessage | { role: "system"; content: string };

const MAX_HISTORY_MESSAGES = 12;
// Explanations, quizzes, and feedback use the same model call. The prompt sets the tutor’s role.
const TUTOR_PROMPT = [
  "You are Explainer, a friendly learning companion. Explain the learner's topic in plain language with a short example.",
  "If the learner says 'quiz me', ask one to three short questions about the latest topic. If there is no topic yet, ask them to choose one.",
  "When the learner answers a quiz, explain what was correct and what to improve.",
  "Keep replies concise. Only refer to conversation context provided here."
].join(" ");

/** Keeps the latest six question and reply pairs, in order, without changing the old list. */
export function appendExchange(history: ChatMessage[], message: string, answer: string): ChatMessage[] {
  return [
    ...history.slice(-(MAX_HISTORY_MESSAGES - 2)),
    { role: "user", content: message },
    { role: "assistant", content: answer }
  ];
}

/** Stores the whole transcript as one record so each exchange is saved together. */
interface HistoryStore {
  read(): Promise<ChatMessage[] | undefined>;
  save(history: ChatMessage[]): Promise<void>;
}

const busyResponse = () => chatError(409, "This chat is already waiting for a reply. Try reloading history in a moment.");

/**
 * Coordinates chat for one session. Storage and the model are supplied by the
 * caller so this logic can run with fake dependencies in component tests.
 */
export class ChatSession {
  private busy = false;

  private readonly storage: HistoryStore;
  private readonly generate: (messages: ModelMessage[]) => Promise<unknown>;

  constructor(storage: HistoryStore, generate: (messages: ModelMessage[]) => Promise<unknown>) {
    this.storage = storage;
    this.generate = generate;
  }

  /** Reads the saved transcript or returns 409 if a turn is still in progress. */
  async history(): Promise<Response> {
    if (this.busy) return busyResponse();
    try {
      return chatJson({ history: (await this.storage.read()) ?? [] });
    } catch {
      return unavailable();
    }
  }

  /** Loads context, asks the model for a reply, and confirms the exchange after saving it. */
  async send(message: string): Promise<Response> {
    if (this.busy) return busyResponse();
    // Claim the session before the first await. Another request can arrive
    // while this one is waiting for the model, even inside one Durable Object.
    this.busy = true;

    try {
      const history = (await this.storage.read()) ?? [];
      const messages: ModelMessage[] = [
        { role: "system", content: TUTOR_PROMPT },
        ...history,
        { role: "user", content: message }
      ];

      let result: unknown;
      try {
        result = await this.generate(messages);
      } catch {
        return chatError(502, "I couldn’t get an answer just now. Please try again.");
      }

      if (!result || typeof result !== "object" || !("response" in result) || typeof result.response !== "string") {
        return chatError(502, "The model did not return an answer. Please try again.");
      }
      const answer = result.response.trim();
      if (!answer) return chatError(502, "The model did not return an answer. Please try again.");

      const updatedHistory = appendExchange(history, message, answer);
      await this.storage.save(updatedHistory);
      return chatJson({ answer, history: updatedHistory });
    } catch {
      return unavailable();
    } finally {
      this.busy = false;
    }
  }
}
