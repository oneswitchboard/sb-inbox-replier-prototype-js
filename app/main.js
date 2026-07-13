import { Hono } from "hono";
import { timingSafeEqual } from "crypto";
import { settings, loadSettings } from "./config.js";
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

function verifyBasicAuth(header) {
  if (!header || !header.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6), "base64").toString();
  const [user, ...rest] = decoded.split(":");
  const pass = rest.join(":");

  const userOk =
    user.length === settings.webhookUser.length &&
    timingSafeEqual(Buffer.from(user), Buffer.from(settings.webhookUser));
  const passOk =
    pass.length === settings.webhookPassword.length &&
    timingSafeEqual(Buffer.from(pass), Buffer.from(settings.webhookPassword));

  return userOk && passOk;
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

export const app = new Hono();

// D1 and secrets/vars are only reachable via `env`, passed into the fetch
// handler per-request — this hydrates the plain module-level `settings` and
// store.js's DB handle from it before any route logic runs.
app.use("*", async (c, next) => {
  loadSettings(c.env);
  store.setDb(c.env.DB);
  await store.initDb();
  await next();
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

app.post("/webhook", async (c) => {
  if (!verifyBasicAuth(c.req.header("Authorization"))) {
    return c.json({ detail: "bad webhook credentials" }, 401);
  }

  const body = await c.req.json();
  let buffered = 0;
  for (const o of extract(body)) {
    if ((o.message_direction ?? "inbound") !== "inbound") continue;
    if (isOptOut(o)) continue;
    const sender = o.from_number ?? o.from ?? "";
    const toNumber = o.to_number ?? o.to ?? "";
    const text = o.text ?? o.body ?? o.message ?? "";
    if (!sender || !text) continue;
    await handleInbound(sender, toNumber, text);
    buffered++;
  }
  return c.json({ ok: true, buffered });
});

app.get("/pending", async (c) => {
  return c.json(await store.listPending());
});

app.post("/approve/:pid", async (c) => {
  const result = await approveHandler(c.req.param("pid"), c.req.query("resolved_by"));
  if (result.error) return c.json({ detail: result.detail }, result.error);
  return c.json(result);
});

app.post("/edit/:pid", async (c) => {
  const pid = c.req.param("pid");
  const p = await store.get(pid);
  if (!p || p.status !== "pending") {
    return c.json({ detail: "no pending draft with that id" }, 404);
  }
  const body = await c.req.json().catch(() => ({}));
  const text = (body?.text ?? "").trim();
  if (!text) return c.json({ detail: "missing 'text'" }, 400);
  const result = await switchboard.send(p.sender, text);
  if (!result.ok) {
    return c.json({ detail: `send failed: ${JSON.stringify(result)}` }, 502);
  }
  await store.resolve(pid, "sent", c.req.query("resolved_by"));
  return c.json({ ok: true, sent: result, to_last4: p.last4 });
});

app.post("/ignore/:pid", async (c) => {
  const result = await ignoreHandler(c.req.param("pid"), c.req.query("resolved_by"));
  if (result.error) return c.json({ detail: result.detail }, result.error);
  return c.json(result);
});

// Tracks which Slack thread is waiting for replacement text after someone
// taps "Edit". Module-level, so it only survives within one Worker isolate —
// if Cloudflare routes the follow-up Slack message to a different isolate,
// the mapping won't be found. Low-traffic single-org bot, so acceptable for
// now; a durable D1-backed version would be needed for guaranteed delivery.
const pendingEdits = new Map();

app.post("/slack-interactions", async (c) => {
  const form = await c.req.parseBody();
  const payload = JSON.parse(form.payload);
  if (payload.type !== "block_actions") return c.json({ ok: true });

  const actions = payload.actions ?? [];
  if (!actions.length) return c.json({ ok: true });

  const action = actions[0];
  const actionId = action.action_id ?? "";
  const pid = action.value ?? "";
  const channel = payload.channel?.id ?? "";
  const messageTs = payload.message?.ts ?? "";
  const slackUser = payload.user?.id ?? payload.user?.username ?? "";

  if (!pid) return c.json({ ok: true });

  if (actionId === "approve") {
    const result = await approveHandler(pid, slackUser);
    await approval.slackResolve(channel, messageTs, "sent", slackUser);
    return c.json(result.error ? { ok: false } : result);
  }

  if (actionId === "ignore") {
    const result = await ignoreHandler(pid, slackUser);
    await approval.slackResolve(channel, messageTs, "dismissed", slackUser);
    return c.json(result.error ? { ok: false } : result);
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
    return c.json({ ok: true });
  }

  return c.json({ ok: true });
});

app.post("/slack-events", async (c) => {
  const data = await c.req.json();

  if (data.type === "url_verification") {
    return c.json({ challenge: data.challenge });
  }

  const event = data.event ?? {};

  if (event.bot_id || event.subtype === "bot_message") {
    return c.json({ ok: true });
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

  return c.json({ ok: true });
});

export default app;
