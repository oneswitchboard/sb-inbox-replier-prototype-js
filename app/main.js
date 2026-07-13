import express from "express";
import { timingSafeEqual } from "crypto";
import { settings } from "./config.js";
import * as store from "./store.js";
import * as switchboard from "./switchboard.js";
import * as drafting from "./drafting.js";
import * as approval from "./approval.js";

const OPT_OUT_WORDS = new Set([
  "STOP",
  "STOPALL",
  "UNSUBSCRIBE",
  "CANCEL",
  "END",
  "QUIT",
]);

function verifyBasicAuth(req, res, next) {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Basic ")) {
    return res.status(401).json({ detail: "bad webhook credentials" });
  }
  const decoded = Buffer.from(header.slice(6), "base64").toString();
  const [user, ...rest] = decoded.split(":");
  const pass = rest.join(":");

  const userOk =
    user.length === settings.webhookUser.length &&
    timingSafeEqual(Buffer.from(user), Buffer.from(settings.webhookUser));
  const passOk =
    pass.length === settings.webhookPassword.length &&
    timingSafeEqual(Buffer.from(pass), Buffer.from(settings.webhookPassword));

  if (!(userOk && passOk)) {
    return res.status(401).json({ detail: "bad webhook credentials" });
  }
  next();
}

// If a still-pending draft from this sender is younger than DEBOUNCE_SECONDS,
// store.addPending folds the new text into it (merged: true) instead of
// starting a fresh one — draft against the combined text and edit the
// existing Slack message in place rather than posting a new one.
async function handleInbound(sender, toNumber, text) {
  const history = await switchboard.thread(sender);
  const pending = await store.addPending(sender, toNumber, text);
  const draft = await drafting.makeDraft(pending.inbound, history);
  await store.setDraft(pending.id, draft.text);
  const row = await store.get(pending.id);

  if (pending.merged) {
    await approval.updateDraft(row);
  } else {
    const ref = await approval.push(row);
    if (ref) await store.setSlackRef(pending.id, ref.channel, ref.ts);
  }
}

function extract(data) {
  if (Array.isArray(data?.data)) {
    return data.data.map((d) => d.object ?? d);
  }
  if (data?.payload) return [data.payload];
  return [data];
}

function isOptOut(o) {
  if (o.is_opt_out || o.is_phone_opted_out) return true;
  const text = (o.text ?? o.body ?? "").trim().toUpperCase();
  return OPT_OUT_WORDS.has(text);
}

export const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

await store.initDb();

app.post("/webhook", verifyBasicAuth, async (req, res) => {
  let buffered = 0;
  for (const o of extract(req.body)) {
    if ((o.message_direction ?? "inbound") !== "inbound") continue;
    if (isOptOut(o)) continue;
    const sender = o.from_number ?? o.from ?? "";
    const toNumber = o.to_number ?? o.to ?? "";
    const text = o.text ?? o.body ?? o.message ?? "";
    if (!sender || !text) continue;
    await handleInbound(sender, toNumber, text);
    buffered++;
  }
  res.json({ ok: true, buffered });
});

app.get("/pending", async (req, res) => {
  res.json(await store.listPending());
});

async function approveHandler(pid, resolvedBy = "") {
  const p = await store.get(pid);
  if (!p || p.status !== "pending") return { error: 404, detail: "no pending draft with that id" };
  const result = await switchboard.send(p.sender, p.draft);
  if (!result.ok) return { error: 502, detail: `send failed: ${JSON.stringify(result)}` };
  await store.resolve(pid, "sent", resolvedBy);
  return { ok: true, sent: result, to_last4: p.last4 };
}

async function ignoreHandler(pid, resolvedBy = "") {
  const p = await store.resolve(pid, "dismissed", resolvedBy);
  if (!p) return { error: 404, detail: "no draft with that id" };
  return { ok: true, dismissed: pid };
}

app.post("/approve/:pid", async (req, res) => {
  const result = await approveHandler(req.params.pid, req.query.resolved_by);
  if (result.error) return res.status(result.error).json({ detail: result.detail });
  res.json(result);
});

app.post("/edit/:pid", async (req, res) => {
  const pid = req.params.pid;
  const p = await store.get(pid);
  if (!p || p.status !== "pending") {
    return res.status(404).json({ detail: "no pending draft with that id" });
  }
  const text = (req.body?.text ?? "").trim();
  if (!text) return res.status(400).json({ detail: "missing 'text'" });
  const result = await switchboard.send(p.sender, text);
  if (!result.ok) {
    return res.status(502).json({ detail: `send failed: ${JSON.stringify(result)}` });
  }
  await store.resolve(pid, "sent", req.query.resolved_by);
  res.json({ ok: true, sent: result, to_last4: p.last4 });
});

app.post("/ignore/:pid", async (req, res) => {
  const result = await ignoreHandler(req.params.pid, req.query.resolved_by);
  if (result.error) return res.status(result.error).json({ detail: result.detail });
  res.json(result);
});

const pendingEdits = new Map();

app.post("/slack-interactions", async (req, res) => {
  const payload = JSON.parse(req.body.payload);
  if (payload.type !== "block_actions") return res.json({ ok: true });

  const actions = payload.actions ?? [];
  if (!actions.length) return res.json({ ok: true });

  const action = actions[0];
  const actionId = action.action_id ?? "";
  const pid = action.value ?? "";
  const channel = payload.channel?.id ?? "";
  const messageTs = payload.message?.ts ?? "";
  const slackUser =
    payload.user?.id ?? payload.user?.username ?? "";

  if (!pid) return res.json({ ok: true });

  if (actionId === "approve") {
    const result = await approveHandler(pid, slackUser);
    await approval.slackResolve(channel, messageTs, "sent", slackUser);
    return res.json(result.error ? { ok: false } : result);
  }

  if (actionId === "ignore") {
    const result = await ignoreHandler(pid, slackUser);
    await approval.slackResolve(channel, messageTs, "dismissed", slackUser);
    return res.json(result.error ? { ok: false } : result);
  }

  if (actionId === "edit") {
    await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${settings.slackBotToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        channel,
        thread_ts: messageTs,
        text: `✏️ Reply in this thread with the replacement text for draft \`${pid}\``,
      }),
    });
    pendingEdits.set(`slack:${messageTs}`, pid);
    return res.json({ ok: true });
  }

  res.json({ ok: true });
});

app.post("/slack-events", async (req, res) => {
  const data = req.body;

  if (data.type === "url_verification") {
    return res.json({ challenge: data.challenge });
  }

  const event = data.event ?? {};

  if (event.bot_id || event.subtype === "bot_message") {
    return res.json({ ok: true });
  }

  const threadTs = event.thread_ts ?? "";
  const text = (event.text ?? "").trim();
  const channel = event.channel ?? "";
  const slackUser = event.user ?? "";
  const editKey = `slack:${threadTs}`;

  if (text && pendingEdits.has(editKey)) {
    const pid = pendingEdits.get(editKey);
    pendingEdits.delete(editKey);
    const p = await store.get(pid);

    if (p && p.status === "pending") {
      const result = await switchboard.send(p.sender, text);
      if (result.ok) {
        await store.resolve(pid, "sent", slackUser);
        await approval.slackResolve(channel, threadTs, "sent", slackUser);
        await fetch("https://slack.com/api/chat.postMessage", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${settings.slackBotToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            channel,
            thread_ts: threadTs,
            text: `✅ Sent edited reply to …${p.last4}:\n"${text}"`,
          }),
        });
      }
    } else {
      await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${settings.slackBotToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          channel,
          thread_ts: threadTs,
          text: `⚠️ Draft \`${pid}\` is no longer pending.`,
        }),
      });
    }
  }

  res.json({ ok: true });
});

// On Vercel, api/index.js imports `app` and hands it directly to the
// platform's request handler — there's no long-lived process to bind a port,
// and calling listen() there would just throw. VERCEL is set automatically
// in that environment.
const PORT = parseInt(process.env.PORT ?? "8080", 10);

const server = process.env.VERCEL
  ? null
  : app.listen(PORT, () => {
      console.log(`reply-desk listening on http://127.0.0.1:${PORT}`);
    });

export { server };
