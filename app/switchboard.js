import { settings } from "./config.js";

function authHeader() {
  const raw = `${settings.switchboardAccountId}:${settings.switchboardSecretKey}`;
  return "Basic " + Buffer.from(raw).toString("base64");
}

function headers() {
  return {
    Authorization: authHeader(),
    "switchboard-beta": "phone-messages-2026-04-06",
    "Content-Type": "application/json",
  };
}

function hasCreds() {
  return !!(settings.switchboardAccountId && settings.switchboardSecretKey);
}

export async function thread(number) {
  if (!hasCreds()) return [];
  const url = `${settings.switchboardBaseUrl}/v1/phones/${number}/messages?page_size=${settings.contextPageSize}`;
  try {
    const res = await fetch(url, { headers: headers(), redirect: "follow" });
    if (!res.ok) return [];
    const data = await res.json();
    const page = data?.data?.page ?? data?.page ?? [];
    return page.map((m) => ({
      text: m.text ?? "",
      direction: m.message_direction ?? "inbound",
      sentTime: m.sent_time ?? null,
    }));
  } catch {
    return [];
  }
}

export async function send(toNumber, text) {
  if (!settings.switchboardLive || !hasCreds()) {
    return { ok: true, dry_run: true, to: toNumber, text };
  }
  const url = `${settings.switchboardBaseUrl}/v1/phones/${toNumber}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ text }),
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`Switchboard send failed: ${res.status}`);
  return { ok: true, dry_run: false, status: res.status };
}
