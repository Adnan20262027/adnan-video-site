const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

const STATE_KEY = "summary-v1";
const ONLINE_WINDOW_MS = 5 * 60 * 1000;
const ALLOWED_EVENTS = new Set([
  "app_first_open",
  "heartbeat",
  "download_success",
  "message_viewed",
  "ad_viewed",
  "ad_clicked",
]);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS });
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function defaultState() {
  return {
    activeDevices: {},
    dailyActive: {},
    installedDevices: {},
    downloadsByDay: {},
    totalDownloads: 0,
    platforms: {},
    messageViews: {},
    adViews: {},
    adClicks: {},
    processedEvents: {},
    updatedAt: new Date().toISOString(),
  };
}

function buildSummary(state) {
  const now = Date.now();
  const today = todayKey();
  for (const [id, ts] of Object.entries(state.activeDevices || {})) {
    if (now - Number(ts) > ONLINE_WINDOW_MS) delete state.activeDevices[id];
  }
  const byMessage = {};
  const uniqueMsgDevs = new Set();
  for (const [mId, list] of Object.entries(state.messageViews || {})) {
    const arr = Array.isArray(list) ? list : [];
    byMessage[mId] = arr.length;
    arr.forEach((d) => uniqueMsgDevs.add(d));
  }
  return {
    onlineNow: Object.keys(state.activeDevices || {}).length,
    activeToday: (state.dailyActive?.[today] || []).length,
    totalInstalls: Object.keys(state.installedDevices || {}).length,
    downloadsToday: Number(state.downloadsByDay?.[today] || 0),
    totalDownloads: Number(state.totalDownloads || 0),
    platforms: state.platforms || {},
    messageViews: { totalUnique: uniqueMsgDevs.size, byMessage },
    adStats: { views: 0, clicks: 0, byAd: {} },
    updatedAt: state.updatedAt || new Date().toISOString(),
  };
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });

  const kv = env.ADNAN_STATS;
  if (!kv) return json({ error: "KV ADNAN_STATS not bound" }, 500);

  let state = (await kv.get(STATE_KEY, { type: "json" })) || defaultState();

  if (request.method === "GET") {
    return json(buildSummary(state));
  }

  if (request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

    const event = String(body.event || "").trim();
    const deviceId = String(body.deviceId || "").trim().slice(0, 128);
    const eventId = String(body.eventId || "").trim().slice(0, 160);

    if (!ALLOWED_EVENTS.has(event) || !deviceId) return json({ ok: true, ignored: true });
    if (eventId && state.processedEvents?.[eventId]) return json({ ok: true, duplicate: true });

    const now = Date.now();
    const today = todayKey();
    state.activeDevices[deviceId] = now;
    state.dailyActive[today] = Array.from(new Set([...(state.dailyActive[today] || []), deviceId]));

    if (event === "app_first_open") {
      state.installedDevices[deviceId] = true;
    } else if (event === "download_success") {
      state.totalDownloads = Number(state.totalDownloads || 0) + 1;
      state.downloadsByDay[today] = Number(state.downloadsByDay[today] || 0) + 1;
      const plat = String(body.platform || "Other").trim() || "Other";
      state.platforms[plat] = Number(state.platforms[plat] || 0) + 1;
    } else if (event === "message_viewed" && body.messageId) {
      const mId = String(body.messageId).trim();
      state.messageViews[mId] = Array.from(new Set([...(state.messageViews[mId] || []), deviceId]));
    }

    if (eventId) {
      state.processedEvents[eventId] = now;
      const keys = Object.keys(state.processedEvents);
      if (keys.length > 500) delete state.processedEvents[keys[0]];
    }
    state.updatedAt = new Date(now).toISOString();

    await kv.put(STATE_KEY, JSON.stringify(state));
    return json({ ok: true, summary: buildSummary(state) });
  }

  return json({ error: "Method not allowed" }, 405);
}
