import { settings } from "./config.js";

function quotedInbound(p) {
  return p.inbound.split(" | ").join("\n");
}

function slackHeaders() {
  return {
    Authorization: `Bearer ${settings.slackBotToken}`,
    "Content-Type": "application/json",
  };
}

function slackBlocks(p) {
  const flag = p.superseded
    ? "♻️ _Updated draft — replaces an earlier unsent one_\n"
    : "";
  return [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `${flag}📩 *SMS from ${p.sender}* (…${p.last4})`,
      },
    },
    {
      type: "section",
      text: { type: "mrkdwn", text: `>${quotedInbound(p)}` },
    },
    {
      type: "section",
      text: { type: "mrkdwn", text: `*Draft reply:*\n_${p.draft}_` },
    },
    {
      type: "actions",
      block_id: `approval_${p.id}`,
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "✅ Approve" },
          style: "primary",
          action_id: "approve",
          value: p.id,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "✏️ Edit" },
          action_id: "edit",
          value: p.id,
        },
        {
          type: "button",
          text: { type: "plain_text", text: "🚫 Ignore" },
          style: "danger",
          action_id: "ignore",
          value: p.id,
        },
      ],
    },
  ];
}

export async function push(p) {
  if (!settings.slackBotToken || !settings.slackChannelId) return null;
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: slackHeaders(),
    body: JSON.stringify({
      channel: settings.slackChannelId,
      text: `📩 SMS from ${p.sender} — draft ready for approval`,
      blocks: slackBlocks(p),
    }),
  });
  const data = await res.json();
  if (!data.ok) return null;
  return { channel: data.channel, ts: data.ts };
}

// Updates an already-posted draft message in place (same buttons, same
// message) instead of posting a new one — used when a burst of messages
// from the same sender gets folded into the same still-pending draft.
export async function updateDraft(p) {
  if (!settings.slackBotToken || !p.slack_channel || !p.slack_ts) return;
  await fetch("https://slack.com/api/chat.update", {
    method: "POST",
    headers: slackHeaders(),
    body: JSON.stringify({
      channel: p.slack_channel,
      ts: p.slack_ts,
      text: `📩 SMS from ${p.sender} — draft ready for approval`,
      blocks: slackBlocks(p),
    }),
  });
}

export async function slackResolve(channel, ts, status, resolvedBy = "") {
  if (!settings.slackBotToken) return;
  const by = resolvedBy ? ` by <@${resolvedBy}>` : "";
  const icons = {
    sent: `✅ Approved & sent${by}`,
    dismissed: `🚫 Ignored${by}`,
  };
  const resp = await fetch("https://slack.com/api/conversations.history", {
    method: "POST",
    headers: slackHeaders(),
    body: JSON.stringify({
      channel,
      latest: ts,
      inclusive: true,
      limit: 1,
    }),
  });
  const original = await resp.json();
  const msgs = original.messages ?? [];
  const oldBlocks = msgs.length
    ? (msgs[0].blocks ?? []).filter((b) => b.type !== "actions")
    : [];

  const resolvedBlocks = [
    {
      type: "section",
      text: { type: "mrkdwn", text: icons[status] ?? status },
    },
  ];

  await fetch("https://slack.com/api/chat.update", {
    method: "POST",
    headers: slackHeaders(),
    body: JSON.stringify({
      channel,
      ts,
      blocks: [...oldBlocks, ...resolvedBlocks],
      text: icons[status] ?? status,
    }),
  });
}
