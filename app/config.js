import { config } from "dotenv";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, "..", ".env") });

function env(key, fallback = "") {
  return process.env[key] ?? fallback;
}

export const settings = {
  switchboardAccountId: env("SWITCHBOARD_ACCOUNT_ID"),
  switchboardSecretKey: env("SWITCHBOARD_SECRET_KEY"),
  switchboardBaseUrl: env("SWITCHBOARD_BASE_URL", "https://api.oneswitchboard.com"),
  switchboardLive: env("SWITCHBOARD_LIVE", "false").toLowerCase() === "true",

  webhookUser: env("WEBHOOK_USER", "openclaw"),
  webhookPassword: env("WEBHOOK_PASSWORD", "changeme"),

  useLlm: env("USE_LLM", "false").toLowerCase() === "true",
  model: env("MODEL", "anthropic:claude-sonnet-4-6"),
  anthropicApiKey: env("ANTHROPIC_API_KEY"),
  openaiApiKey: env("OPENAI_API_KEY"),
  contextPageSize: parseInt(env("CONTEXT_PAGE_SIZE", "25"), 10),

  slackBotToken: env("SLACK_BOT_TOKEN"),
  slackChannelId: env("SLACK_CHANNEL_ID"),

  dbUrl: env("DB_URL", "sqlite:///pending.db"),

  redisUrl: env("REDIS_URL"),
  debounceSeconds: parseInt(env("DEBOUNCE_SECONDS", "30"), 10),
};
