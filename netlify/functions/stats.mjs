import { getStore } from "@netlify/blobs";

const STORE_NAME = "adnan-stats";
const STATE_KEY = "summary-v1";
const LOCK_KEY = "summary-v1-write-lock";
const ONLINE_WINDOW_MS = 5 * 60 * 1000;
const MAX_DAYS_RETAINED = 30;
const MAX_PROCESSED_EVENT_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const LOCK_LEASE_MS = 30 * 1000;
const LOCK_ATTEMPTS = 24;
const MAX_BODY_BYTES = 16 * 1024;

const ALLOWED_EVENTS = new Set([
  "app_first_open",
  "heartbeat",
  "download_success",
  "message_viewed",
  "ad_viewed",
  "ad_clicked",
]);

const ALLOWED_PLATFORMS = new Set([
  "YouTube", "TikTok", "Instagram", "Facebook", "Twitter", "Direct", "Other",
]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, ...extraHeaders },
  });
}

function getTodayKey(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function sanitizeId(raw, maxLen = 128) {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/[^\w.\-:@]/g, "").slice(0, maxLen);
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
    processedEvents: {},
    updatedAt: new Date(nowMs).toISOString(),
  };
}

function normalizeState(raw, nowMs = Date.now()) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return createEmptyState(nowMs);

  const legacyProcessed = {};
  if (Array.isArray(raw.recentEvents)) {
    for (const id of raw.recentEvents) {
      const safe = sanitizeId(id, 160);
      if (safe) legacyProcessed[safe] = nowMs;
    }
  }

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
    processedEvents: {
      ...legacyProcessed,
      ...(raw.processedEvents && typeof raw.processedEvents === "object" ? raw.processedEvents : {}),
    },
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date(nowMs).toISOString(),
  };

  for (const [devId, ts] of Object.entries(state.activeDevices)) {
    if (!Number.isFinite(Number(ts)) || nowMs - Number(ts) > ONLINE_WINDOW_MS) delete state.activeDevices[devId];
  }

  const cutoffDate = getTodayKey(nowMs - MAX_DAYS_RETAINED * 24 * 60 * 60 * 1000);
  for (const day of Object.keys(state.dailyActive)) if (day < cutoffDate) delete state.dailyActive[day];
  for (const day of Object.keys(state.downloadsByDay)) if (day < cutoffDate) delete state.downloadsByDay[day];

  const eventCutoff = nowMs - MAX_PROCESSED_EVENT_AGE_MS;
  for (const [eventId, timestamp] of Object.entries(state.processedEvents)) {
    if (!Number.isFinite(Number(timestamp)) || Number(timestamp) < eventCutoff) delete state.processedEvents[eventId];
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
  const platforms = {};
  for (const [key, value] of Object.entries(state.platforms)) {
    const count = Number(value || 0);
    if (count > 0) platforms[key] = count;
  }

  const byMessage = {};
  const uniqueMessageDevices = new Set();
  for (const [messageId, devices] of Object.entries(state.messageViews)) {
    const list = Array.isArray(devices) ? devices : [];
    byMessage[messageId] = list.length;
    for (const device of list) uniqueMessageDevices.add(device);
  }

  const byAd = {};
  const allAdKeys = new Set([...Object.keys(state.adViews), ...Object.keys(state.adClicks)]);
  const uniqueAdViewers = new Set();
  const uniqueAdClickers = new Set();
  for (const adKey of allAdKeys) {
    const views = Array.isArray(state.adViews[adKey]) ? state.adViews[adKey] : [];
    const clicks = Array.isArray(state.adClicks[adKey]) ? state.adClicks[adKey] : [];
    byAd[adKey] = { views: views.length, clicks: clicks.length };
    for (const device of views) uniqueAdViewers.add(device);
    for (const device of clicks) uniqueAdClickers.add(device);
  }

  return {
    onlineNow,
    activeToday: todayDevices.length,
    totalInstalls: Object.keys(state.installedDevices).length,
    downloadsToday: Number(state.downloadsByDay[today] || 0),
    totalDownloads: Number(state.totalDownloads || 0),
    platforms,
    messageViews: { totalUnique: uniqueMessageDevices.size, byMessage },
    adStats: { views: uniqueAdViewers.size, clicks: uniqueAdClickers.size, byAd },
    updatedAt: state.updatedAt || new Date(nowMs).toISOString(),
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireWriteLock(store) {
  const owner = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
    const now = Date.now();
    const current = await store.getWithMetadata(LOCK_KEY, { type: "json", consistency: "strong" });
    const lockValue = { owner, expiresAt: now + LOCK_LEASE_MS };

    if (!current) {
      const result = await store.setJSON(LOCK_KEY, lockValue, { onlyIfNew: true });
      if (result.modified) return { owner, etag: result.etag };
    } else if (Number(current.data?.expiresAt || 0) <= now) {
      const result = await store.setJSON(LOCK_KEY, lockValue, { onlyIfMatch: current.etag });
      if (result.modified) return { owner, etag: result.etag };
    }

    await delay(Math.min(40 + attempt * 15, 250));
  }
  return null;
}

async function releaseWriteLock(store, lock) {
  if (!lock?.etag) return;
  try {
    // Expire only our own lock revision; never overwrite a newer owner's lock.
    await store.setJSON(LOCK_KEY, { owner: "", expiresAt: 0 }, { onlyIfMatch: lock.etag });
  } catch {
    // The lease expires automatically if release fails.
  }
}

async function readStateWithEtag(store, nowMs) {
  const entry = await store.getWithMetadata(STATE_KEY, { type: "json", consistency: "strong" });
  return { state: normalizeState(entry?.data, nowMs), etag: entry?.etag || null };
}

async function saveStateConditionally(store, state, etag) {
  if (etag) return store.setJSON(STATE_KEY, state, { onlyIfMatch: etag });
  return store.setJSON(STATE_KEY, state, { onlyIfNew: true });
}

async function parseRequestBody(req) {
  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES) return { error: "Payload too large", status: 413 };
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) return { error: "Payload too large", status: 413 };
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { error: "Invalid JSON body", status: 400 };
  }
}

export default async function handler(req, _context) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "GET" && req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const store = getStore({ name: STORE_NAME, consistency: "strong" });
    const nowMs = Date.now();

    if (req.method === "GET") {
      const { state } = await readStateWithEtag(store, nowMs);
      return jsonResponse(buildPublicSummary(state, nowMs), 200);
    }

    const parsed = await parseRequestBody(req);
    if (parsed.error) return jsonResponse({ error: parsed.error }, parsed.status);
    const body = parsed.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse({ error: "Payload must be a JSON object" }, 400);
    }

    const event = typeof body.event === "string" ? body.event.trim() : "";
    if (!ALLOWED_EVENTS.has(event)) return jsonResponse({ error: "Unsupported analytics event" }, 400);

    const deviceId = sanitizeId(body.deviceId, 128);
    const eventId = sanitizeId(body.eventId, 160);
    const appVersion = typeof body.appVersion === "string" ? body.appVersion.trim().slice(0, 32) : "";
    if (!deviceId) return jsonResponse({ error: "Missing or invalid deviceId" }, 400);
    if (!eventId) return jsonResponse({ error: "Missing or invalid eventId" }, 400);
    if (!appVersion) return jsonResponse({ error: "Missing appVersion" }, 400);

    const meta = body.meta && typeof body.meta === "object" && !Array.isArray(body.meta) ? body.meta : {};
    const lock = await acquireWriteLock(store);
    if (!lock) {
      return jsonResponse({ ok: false, retryable: true, error: "Analytics write is busy; retry later" }, 503, { "Retry-After": "2" });
    }

    try {
      const { state, etag } = await readStateWithEtag(store, Date.now());
      if (state.processedEvents[eventId]) {
        return jsonResponse({ ok: true, deduplicated: true, updatedAt: state.updatedAt }, 200);
      }

      const commitTime = Date.now();
      const today = getTodayKey(commitTime);
      state.activeDevices[deviceId] = commitTime;
      if (!Array.isArray(state.dailyActive[today])) state.dailyActive[today] = [];
      addUniqueToBucket(state.dailyActive, today, deviceId);

      if (event === "app_first_open") {
        if (!state.installedDevices[deviceId]) state.installedDevices[deviceId] = commitTime;
      } else if (event === "download_success") {
        const rawPlatform = typeof meta.platform === "string" ? meta.platform.trim() : "Other";
        const platform = ALLOWED_PLATFORMS.has(rawPlatform) ? rawPlatform : "Other";
        state.totalDownloads += 1;
        state.downloadsByDay[today] = Number(state.downloadsByDay[today] || 0) + 1;
        state.platforms[platform] = Number(state.platforms[platform] || 0) + 1;
      } else if (event === "message_viewed") {
        const messageId = sanitizeId(typeof meta.messageId === "string" ? meta.messageId : "", 80);
        if (messageId) addUniqueToBucket(state.messageViews, messageId, deviceId);
      } else if (event === "ad_viewed") {
        const adKey = sanitizeId(typeof meta.adKey === "string" ? meta.adKey : "default_ad", 100) || "default_ad";
        addUniqueToBucket(state.adViews, adKey, deviceId);
      } else if (event === "ad_clicked") {
        const adKey = sanitizeId(typeof meta.adKey === "string" ? meta.adKey : "default_ad", 100) || "default_ad";
        addUniqueToBucket(state.adClicks, adKey, deviceId);
      }

      state.processedEvents[eventId] = commitTime;
      state.updatedAt = new Date(commitTime).toISOString();
      const saved = await saveStateConditionally(store, state, etag);
      if (!saved.modified) {
        return jsonResponse({ ok: false, retryable: true, error: "Analytics state changed; retry event" }, 503, { "Retry-After": "2" });
      }
      return jsonResponse({ ok: true, updatedAt: state.updatedAt }, 200);
    } finally {
      await releaseWriteLock(store, lock);
    }
  } catch (err) {
    console.error("Stats function error:", err);
    return jsonResponse({ ok: false, retryable: true, error: "Stats storage unavailable" }, 500, { "Retry-After": "5" });
  }
}
