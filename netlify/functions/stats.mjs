import { getStore } from "@netlify/blobs";

const STORE_NAME = "adnan-stats";
const STATE_KEY = "summary-v1";
const ONLINE_WINDOW_MS = 5 * 60 * 1000;
const MAX_RECENT_EVENTS = 2500;
const MAX_DAYS_RETAINED = 7;

const ALLOWED_EVENTS = new Set([
  "app_first_open",
  "heartbeat",
  "download_success",
  "message_viewed",
  "ad_viewed",
  "ad_clicked",
]);

const ALLOWED_PLATFORMS = new Set([
  "YouTube",
  "TikTok",
  "Instagram",
  "Facebook",
  "Twitter",
  "Direct",
  "Other",
]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: CORS_HEADERS,
  });
}

function getTodayKey(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function sanitizeId(raw, maxLen = 128) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().replace(/[^\w.\-:@]/g, "");
  return cleaned.slice(0, maxLen);
}

function createEmptyState(nowMs = Date.now()) {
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
    recentEvents: [],
    updatedAt: new Date(nowMs).toISOString(),
  };
}

function normalizeState(raw, nowMs = Date.now()) {
  const base = createEmptyState(nowMs);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;

  const state = {
    activeDevices: raw.activeDevices && typeof raw.activeDevices === "object" ? { ...raw.activeDevices } : {},
    dailyActive: raw.dailyActive && typeof raw.dailyActive === "object" ? { ...raw.dailyActive } : {},
    installedDevices: raw.installedDevices && typeof raw.installedDevices === "object" ? { ...raw.installedDevices } : {},
    downloadsByDay: raw.downloadsByDay && typeof raw.downloadsByDay === "object" ? { ...raw.downloadsByDay } : {},
    totalDownloads: Number.isFinite(Number(raw.totalDownloads)) ? Math.max(0, Number(raw.totalDownloads)) : 0,
    platforms: raw.platforms && typeof raw.platforms === "object" ? { ...raw.platforms } : {},
    messageViews: raw.messageViews && typeof raw.messageViews === "object" ? { ...raw.messageViews } : {},
    adViews: raw.adViews && typeof raw.adViews === "object" ? { ...raw.adViews } : {},
    adClicks: raw.adClicks && typeof raw.adClicks === "object" ? { ...raw.adClicks } : {},
    recentEvents: Array.isArray(raw.recentEvents) ? raw.recentEvents.slice(-MAX_RECENT_EVENTS) : [],
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date(nowMs).toISOString(),
  };

  // Prune active devices older than 5 minutes
  for (const [devId, ts] of Object.entries(state.activeDevices)) {
    if (!Number.isFinite(Number(ts)) || nowMs - Number(ts) > ONLINE_WINDOW_MS) {
      delete state.activeDevices[devId];
    }
  }

  // Prune daily buckets older than MAX_DAYS_RETAINED days
  const cutoffDate = getTodayKey(nowMs - MAX_DAYS_RETAINED * 24 * 60 * 60 * 1000);
  for (const day of Object.keys(state.dailyActive)) {
    if (day < cutoffDate) delete state.dailyActive[day];
  }
  for (const day of Object.keys(state.downloadsByDay)) {
    if (day < cutoffDate) delete state.downloadsByDay[day];
  }

  return state;
}

function addUniqueToBucket(mapObj, key, value) {
  if (!key || !value) return false;
  const list = Array.isArray(mapObj[key]) ? mapObj[key] : [];
  if (list.includes(value)) return false;
  list.push(value);
  mapObj[key] = list;
  return true;
}

function buildPublicSummary(state, nowMs = Date.now()) {
  const today = getTodayKey(nowMs);
  const onlineNow = Object.keys(state.activeDevices).length;
  const todayDevices = Array.isArray(state.dailyActive[today]) ? state.dailyActive[today] : [];
  const activeToday = todayDevices.length;
  const totalInstalls = Object.keys(state.installedDevices).length;
  const downloadsToday = Number(state.downloadsByDay[today] || 0);
  const totalDownloads = Number(state.totalDownloads || 0);

  const platforms = {};
  for (const [k, v] of Object.entries(state.platforms)) {
    const n = Number(v || 0);
    if (n > 0) platforms[k] = n;
  }

  const byMessage = {};
  const uniqueMsgDevices = new Set();
  for (const [msgId, devList] of Object.entries(state.messageViews)) {
    const arr = Array.isArray(devList) ? devList : [];
    byMessage[msgId] = arr.length;
    for (const d of arr) uniqueMsgDevices.add(d);
  }

  const byAd = {};
  const allAdKeys = new Set([...Object.keys(state.adViews), ...Object.keys(state.adClicks)]);
  const uniqueAdViewers = new Set();
  const uniqueAdClickers = new Set();

  for (const adKey of allAdKeys) {
    const viewsArr = Array.isArray(state.adViews[adKey]) ? state.adViews[adKey] : [];
    const clicksArr = Array.isArray(state.adClicks[adKey]) ? state.adClicks[adKey] : [];
    byAd[adKey] = {
      views: viewsArr.length,
      clicks: clicksArr.length,
    };
    for (const d of viewsArr) uniqueAdViewers.add(d);
    for (const d of clicksArr) uniqueAdClickers.add(d);
  }

  return {
    onlineNow,
    activeToday,
    totalInstalls,
    downloadsToday,
    totalDownloads,
    platforms,
    messageViews: {
      totalUnique: uniqueMsgDevices.size,
      byMessage,
    },
    adStats: {
      views: uniqueAdViewers.size,
      clicks: uniqueAdClickers.size,
      byAd,
    },
    updatedAt: state.updatedAt || new Date(nowMs).toISOString(),
  };
}

export default async function handler(req, _context) {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (req.method !== "GET" && req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const store = getStore(STORE_NAME);
    const nowMs = Date.now();
    const rawStored = await store.get(STATE_KEY, { type: "json" }).catch(() => null);
    const state = normalizeState(rawStored, nowMs);

    if (req.method === "GET") {
      return jsonResponse(buildPublicSummary(state, nowMs), 200);
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body" }, 400);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse({ error: "Payload must be a JSON object" }, 400);
    }

    const event = typeof body.event === "string" ? body.event.trim() : "";
    if (!ALLOWED_EVENTS.has(event)) {
      return jsonResponse({ error: "Unsupported analytics event" }, 400);
    }

    const deviceId = sanitizeId(body.deviceId, 128);
    if (!deviceId) {
      return jsonResponse({ error: "Missing deviceId" }, 400);
    }

    const eventId = sanitizeId(body.eventId, 160) || `${event}_${deviceId}_${nowMs}`;
    const meta = body.meta && typeof body.meta === "object" && !Array.isArray(body.meta) ? body.meta : {};

    if (state.recentEvents.includes(eventId)) {
      return jsonResponse({ ok: true, deduplicated: true }, 200);
    }

    const today = getTodayKey(nowMs);
    state.activeDevices[deviceId] = nowMs;
    addUniqueToBucket(state.dailyActive, today, deviceId);

    if (event === "app_first_open") {
      if (!state.installedDevices[deviceId]) {
        state.installedDevices[deviceId] = nowMs;
      }
    } else if (event === "download_success") {
      const rawPlatform = typeof meta.platform === "string" ? meta.platform.trim() : "Other";
      const platform = ALLOWED_PLATFORMS.has(rawPlatform) ? rawPlatform : "Other";
      state.totalDownloads += 1;
      state.downloadsByDay[today] = Number(state.downloadsByDay[today] || 0) + 1;
      state.platforms[platform] = Number(state.platforms[platform] || 0) + 1;
    } else if (event === "message_viewed") {
      const messageId = sanitizeId(String(meta.messageId || ""), 80);
      if (messageId) {
        addUniqueToBucket(state.messageViews, messageId, deviceId);
      }
    } else if (event === "ad_viewed") {
      const adKey = sanitizeId(String(meta.adKey || "default_ad"), 100) || "default_ad";
      addUniqueToBucket(state.adViews, adKey, deviceId);
    } else if (event === "ad_clicked") {
      const adKey = sanitizeId(String(meta.adKey || "default_ad"), 100) || "default_ad";
      addUniqueToBucket(state.adClicks, adKey, deviceId);
    }

    state.recentEvents.push(eventId);
    if (state.recentEvents.length > MAX_RECENT_EVENTS) {
      state.recentEvents = state.recentEvents.slice(-MAX_RECENT_EVENTS);
    }
    state.updatedAt = new Date(nowMs).toISOString();

    await store.setJSON(STATE_KEY, state);

    return jsonResponse({ ok: true, updatedAt: state.updatedAt }, 200);
  } catch (err) {
    console.error("Stats function error:", err);
    return jsonResponse({ error: "Stats storage unavailable" }, 500);
  }
}
