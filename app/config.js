// Workers bindings (vars, secrets, D1) are only reachable through the `env`
// parameter passed into the fetch handler — nodejs_compat does NOT mirror
// them onto process.env. `settings` is a single mutable object that
// loadSettings() re-populates from `env` on each request (cheap — no I/O),
// so every other module can keep importing and reading it exactly like a
// plain settings singleton.
function env(e, key, fallback = "") {
  return e[key] ?? fallback;
}

export const settings = {
  switchboardAccountId: "",
  switchboardSecretKey: "",
  switchboardBaseUrl: "https://api.oneswitchboard.com",
  switchboardLive: false,

  webhookUser: "openclaw",
  webhookPassword: "changeme",

  useLlm: false,
  model: "anthropic:claude-sonnet-4-6",
  anthropicApiKey: "",
  openaiApiKey: "",
  contextPageSize: 25,

  slackBotToken: "",
  slackChannelId: "",

  debounceSeconds: 30,
};

export function loadSettings(e) {
  settings.switchboardAccountId = env(e, "SWITCHBOARD_ACCOUNT_ID");
  settings.switchboardSecretKey = env(e, "SWITCHBOARD_SECRET_KEY");
  settings.switchboardBaseUrl = env(e, "SWITCHBOARD_BASE_URL", "https://api.oneswitchboard.com");
  settings.switchboardLive = env(e, "SWITCHBOARD_LIVE", "false").toLowerCase() === "true";

  settings.webhookUser = env(e, "WEBHOOK_USER", "openclaw");
  settings.webhookPassword = env(e, "WEBHOOK_PASSWORD", "changeme");

  settings.useLlm = env(e, "USE_LLM", "false").toLowerCase() === "true";
  settings.model = env(e, "MODEL", "anthropic:claude-sonnet-4-6");
  settings.anthropicApiKey = env(e, "ANTHROPIC_API_KEY");
  settings.openaiApiKey = env(e, "OPENAI_API_KEY");
  settings.contextPageSize = parseInt(env(e, "CONTEXT_PAGE_SIZE", "25"), 10);

  settings.slackBotToken = env(e, "SLACK_BOT_TOKEN");
  settings.slackChannelId = env(e, "SLACK_CHANNEL_ID");

  settings.debounceSeconds = parseFloat(env(e, "DEBOUNCE_SECONDS", "30"));

  return settings;
}
