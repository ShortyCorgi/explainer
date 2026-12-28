import { WorkerEntrypoint } from "cloudflare:workers";

/** Replaces the Workers AI binding in integration tests with predictable replies. */
export default class ModelStub extends WorkerEntrypoint {
  async run(model: string, { messages, max_tokens }: {
    messages: { role: string; content: string }[];
    max_tokens: number;
  }) {
    console.info("test model invoked");
    if (!model.includes("llama-3.3") || max_tokens !== 400 || messages[0]?.role !== "system") {
      throw new Error("Unexpected model configuration");
    }

    const question = messages.at(-1)?.content;
    if (question === "How do APIs work?") {
      return { response: "An API is an agreed way for software to communicate." };
    }
    if (question === "quiz me" && messages.some(({ content }) => content === "How do APIs work?")) {
      return { response: "What does an API let software do?" };
    }
    if (question === "Software can communicate") {
      return { response: "Correct. An API lets software exchange information." };
    }
    if (question === "Literal text") return { response: "<b>plain text</b>" };
    if (question === "Slow answer") {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return { response: "One reply after a delay." };
    }

    throw new Error("Unexpected test message");
  }
}
