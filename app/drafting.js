// Workers has no filesystem — wrangler.toml's [[rules]] entry bundles this
// file's text in at deploy time instead. Editing reply_rules.md and
// redeploying still requires no code changes, same as the other branches.
import RULES from "../reply_rules.md";
import { settings } from "./config.js";

function formatContext(inbound, history) {
  const lines = [...history]
    .reverse()
    .map((m) => `${m.direction.toUpperCase()}: ${m.text}`);
  const hist = lines.length ? lines.join("\n") : "(no prior messages on file)";
  return (
    "You are the professional SMS reply desk for the user's organization.\n" +
    "Recent thread (one page, oldest first):\n" +
    `${hist}\n\n` +
    "UNREPLIED inbound message(s) to answer now:\n" +
    `${inbound}\n\n` +
    "Draft ONE reply covering all unreplied messages. Use the thread above as context: " +
    "stay consistent, don't re-answer what was already answered, don't contradict a prior reply.\n\n" +
    `--- Reply rules (always apply) ---\n${RULES}`
  );
}

async function llmDraft(inbound, history) {
  const prompt = formatContext(inbound, history);
  const [provider, ...modelParts] = settings.model.split(":");
  const modelName = modelParts.join(":");

  if (provider === "anthropic") {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({
      apiKey: settings.anthropicApiKey || undefined,
    });
    const msg = await client.messages.create({
      model: modelName,
      max_tokens: 1024,
      messages: [{ role: "user", content: prompt }],
    });
    const text = msg.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
    return { text, usedContext: history.length > 0 };
  }

  if (provider === "openai") {
    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({ apiKey: settings.openaiApiKey || undefined });
    const res = await client.chat.completions.create({
      model: modelName,
      messages: [{ role: "user", content: prompt }],
      max_tokens: 1024,
    });
    const text = res.choices[0]?.message?.content ?? "";
    return { text, usedContext: history.length > 0 };
  }

  throw new Error(`Unsupported model provider: ${provider}`);
}

function stubDraft(inbound, history) {
  const used = history.length > 0;
  const ctx = used ? " (continuing our earlier conversation)" : "";
  return {
    text:
      `Thank you for reaching out${ctx}. We've received your message and ` +
      "will follow up shortly. Please let us know if there's anything else we can help with.",
    usedContext: used,
  };
}

export async function makeDraft(inbound, history) {
  if (settings.useLlm) {
    try {
      return await llmDraft(inbound, history);
    } catch (e) {
      const fallback = stubDraft(inbound, history);
      return {
        text: `${fallback.text}  [llm_fallback: ${e.message}]`,
        usedContext: fallback.usedContext,
      };
    }
  }
  return stubDraft(inbound, history);
}
