import { isValidAdminSession } from "../../lib/adminSession.js";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

const STATE_KEY = "summary-v2";
const ONLINE_WINDOW_MS = 15 * 60 * 1000;
const POSSIBLY_REMOVED_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const HEARTBEAT_WRITE_INTERVAL_MS = 10 * 60 * 1000;
const EVENT_RETENTION_MS = 400 * 24 * 60 * 60 * 1000;
const ALLOWED_EVENTS = new Set([
  "app_first_open", "app_update", "heartbeat", "download_success",
  "message_viewed", "ad_viewed", "ad_clicked", "website_visit",
]);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS_HEADERS });
}
function todayKey() { return new Date().toISOString().slice(0, 10); }
function cleanMap(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
function defaultState() {
  return {
    activeDevices: {}, dailyActive: {}, installedDevices: {}, installsByDay: {},
    dailyVisits: {}, totalVisits: 0, downloadsByDay: {}, totalDownloads: 0,
    updatesByVersion: {}, totalUpdates: 0, platforms: {}, countries: {},
    messageViews: {}, adViews: {}, adClicks: {}, processedEvents: {},
    updatedAt: new Date().toISOString(),
  };
}
function normalizeState(raw) {
  const base = defaultState();
  const s = raw && typeof raw === "object" ? raw : {};
  for (const key of Object.keys(base)) {
    if (key === "updatedAt") continue;
    if (typeof base[key] === "number") base[key] = Number(s[key] || 0);
    else if (typeof base[key] === "object") base[key] = cleanMap(s[key]);
  }
  base.updatedAt = typeof s.updatedAt === "string" ? s.updatedAt : base.updatedAt;
  return base;
}
function countryName(code) {
  const names = { YE: "اليمن", SA: "السعودية", EG: "مصر", AE: "الإمارات", OM: "عُمان", IQ: "العراق", JO: "الأردن", KW: "الكويت", QA: "قطر", BH: "البحرين", US: "الولايات المتحدة", GB: "بريطانيا", TR: "تركيا" };
  return names[code] || code || "غير معروف";
}
async function loadState(kv) {
  const current = await kv.get(STATE_KEY, { type: "json" });
  if (current) return normalizeState(current);

  // One-time migration keeps the existing install/download history from summary-v1.
  const legacy = await kv.get("summary-v1", { type: "json" });
  if (!legacy || typeof legacy !== "object") return defaultState();
  const migrated = defaultState();
  migrated.dailyActive = cleanMap(legacy.dailyActive);
  migrated.installsByDay = cleanMap(legacy.installsByDay);
  migrated.downloadsByDay = cleanMap(legacy.downloadsByDay);
  migrated.totalDownloads = Number(legacy.totalDownloads || 0);
  migrated.platforms = cleanMap(legacy.platforms);
  migrated.messageViews = cleanMap(legacy.messageViews);
  migrated.processedEvents = cleanMap(legacy.processedEvents);
  migrated.activeDevices = cleanMap(legacy.activeDevices);
  const oldInstalls = cleanMap(legacy.installedDevices);
  for (const deviceId of Object.keys(oldInstalls)) {
    migrated.installedDevices[deviceId] = {
      firstSeen: 0,
      lastSeen: Number(migrated.activeDevices[deviceId] || 0),
      appVersion: "unknown",
      country: "XX",
    };
  }
  migrated.updatedAt = typeof legacy.updatedAt === "string" ? legacy.updatedAt : migrated.updatedAt;
  await kv.put(STATE_KEY, JSON.stringify(migrated));
  return migrated;
}

function buildSummary(state) {
  const now = Date.now();
  const today = todayKey();
  const devices = Object.entries(state.installedDevices).map(([deviceId, record]) => {
    const lastSeen = Number(record?.lastSeen || 0);
    const age = now - lastSeen;
    const status = !lastSeen ? "unknown" : age <= ONLINE_WINDOW_MS ? "online" : age <= POSSIBLY_REMOVED_AFTER_MS ? "inactive" : "possibly_removed";
    return {
      deviceId, firstSeen: record?.firstSeen || 0, lastSeen,
      appVersion: record?.appVersion || "unknown", country: record?.country || "XX",
      countryName: countryName(record?.country || "XX"), status,
    };
  }).sort((a, b) => b.lastSeen - a.lastSeen);
  const onlineNow = devices.filter((d) => d.status === "online").length;
  const activeToday = (state.dailyActive[today] || []).length;
  const monthCutoff = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const monthlyActiveSet = new Set();
  for (const [day, ids] of Object.entries(state.dailyActive)) {
    if (day >= monthCutoff && Array.isArray(ids)) ids.forEach((id) => monthlyActiveSet.add(id));
  }
  const installsToday = Number(state.installsByDay[today] || 0);
  const installsMonth = Object.entries(state.installsByDay)
    .filter(([day]) => day >= monthCutoff)
    .reduce((sum, [, count]) => sum + Number(count || 0), 0);
  const countries = {};
  for (const d of devices) {
    const code = d.country || "XX";
    countries[code] = (countries[code] || 0) + 1;
  }
  const messageById = {};
  const messageDevices = new Set();
  for (const [id, list] of Object.entries(state.messageViews)) {
    const arr = Array.isArray(list) ? list : [];
    messageById[id] = arr.length;
    arr.forEach((x) => messageDevices.add(x));
  }
  const adViews = Object.values(state.adViews).reduce((n, v) => n + Number(v || 0), 0);
  const adClicks = Object.values(state.adClicks).reduce((n, v) => n + Number(v || 0), 0);
  return {
    onlineNow, activeToday, activeMonth: monthlyActiveSet.size, installsToday, installsMonth, totalInstalls: devices.length,
    activeDevices: devices.filter((d) => d.status === "online").length,
    inactiveDevices: devices.filter((d) => d.status === "inactive").length,
    possiblyRemoved: devices.filter((d) => d.status === "possibly_removed").length,
    downloadsToday: Number(state.downloadsByDay[today] || 0),
    totalDownloads: Number(state.totalDownloads || 0),
    totalVisits: Number(state.totalVisits || 0),
    visitsToday: Number(state.dailyVisits[today] || 0),
    totalUpdates: Number(state.totalUpdates || 0),
    updatesByVersion: state.updatesByVersion,
    countries: Object.entries(countries).map(([code, count]) => ({ code, name: countryName(code), count })).sort((a, b) => b.count - a.count),
    devices: devices.slice(0, 500),
    platforms: state.platforms,
    messageViews: { totalUnique: messageDevices.size, byMessage: messageById },
    adStats: { views: adViews, clicks: adClicks, byAd: { ...state.adViews } },
    updatedAt: state.updatedAt,
  };
}
function trimOldData(state, now) {
  const cutoff = now - EVENT_RETENTION_MS;
  for (const [id, ts] of Object.entries(state.processedEvents)) if (Number(ts) < cutoff) delete state.processedEvents[id];
  const dayCutoff = new Date(now - EVENT_RETENTION_MS).toISOString().slice(0, 10);
  for (const mapName of ["dailyActive", "dailyVisits", "downloadsByDay", "installsByDay"]) {
    for (const key of Object.keys(state[mapName])) if (key < dayCutoff) delete state[mapName][key];
  }
}

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  const kv = env.ADNAN_STATS;
  if (!kv) return json({ error: "Cloudflare KV binding ADNAN_STATS is missing" }, 500);
  let state;
  try { state = await loadState(kv); }
  catch { return json({ error: "Unable to read ADNAN_STATS" }, 503); }

  const action = new URL(request.url).searchParams.get("action") || "";
  if (action === "backup" && request.method === "GET") {
    if (!(await isValidAdminSession(request, env.ADMIN_SESSION_SECRET))) return json({ error: "Unauthorized" }, 401);
    const backup = {
      format: "adnan-video-stats-backup",
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      sourceKey: STATE_KEY,
      state,
    };
    return new Response(JSON.stringify(backup, null, 2), {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="adnan-video-backup-${new Date().toISOString().slice(0,10)}.json"`,
      },
    });
  }
  if (action === "restore" && request.method === "POST") {
    if (!(await isValidAdminSession(request, env.ADMIN_SESSION_SECRET))) return json({ error: "Unauthorized" }, 401);
    let backup;
    try { backup = await request.json(); } catch { return json({ error: "Invalid backup JSON" }, 400); }
    if (backup?.format !== "adnan-video-stats-backup" || !backup.state || typeof backup.state !== "object" || Array.isArray(backup.state)) {
      return json({ error: "Backup format is not supported" }, 400);
    }
    const restored = normalizeState(backup.state);
    if (!restored.installedDevices || !restored.processedEvents) return json({ error: "Backup is incomplete" }, 400);
    restored.updatedAt = new Date().toISOString();
    try {
      await kv.put(STATE_KEY, JSON.stringify(restored));
      state = restored;
      return json({ ok: true, restoredDevices: Object.keys(restored.installedDevices).length, updatedAt: restored.updatedAt });
    } catch {
      return json({ error: "Unable to restore backup to ADNAN_STATS" }, 503);
    }
  }

  if (request.method === "GET") {
    if (!(await isValidAdminSession(request, env.ADMIN_SESSION_SECRET))) return json({ error: "Unauthorized" }, 401);
    return json(buildSummary(state));
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const event = String(body.event || "").trim();
  const deviceId = String(body.deviceId || "").trim().slice(0, 128);
  const eventId = String(body.eventId || "").trim().slice(0, 160);
  const appVersion = String(body.appVersion || "unknown").trim().slice(0, 40);
  if (!ALLOWED_EVENTS.has(event) || !deviceId || !eventId) return json({ ok: false, error: "Invalid event payload" }, 400);
  if (Object.prototype.hasOwnProperty.call(state.processedEvents, eventId)) return json({ ok: true, duplicate: true });

  const now = Date.now();
  if (event === "heartbeat") {
    const previousDevice = state.installedDevices[deviceId];
    if (previousDevice && now - Number(previousDevice.lastSeen || 0) < HEARTBEAT_WRITE_INTERVAL_MS) {
      // Acknowledge frequent heartbeats without a KV write; next heartbeat refreshes lastSeen.
      return json({ ok: true, throttled: true });
    }
  }

  const today = todayKey();
  const country = String(request.cf?.country || "XX").toUpperCase().slice(0, 2);
  const meta = cleanMap(body.meta);
  const isAppDevice = !deviceId.startsWith("web_") && event !== "website_visit";

  if (event === "website_visit") {
    // One visit per browser visitor per UTC day; the client uses a random, non-hardware visitor ID.
    state.dailyVisits[today] = Number(state.dailyVisits[today] || 0) + 1;
    state.totalVisits = Number(state.totalVisits || 0) + 1;
  }

  if (isAppDevice) {
    const previous = state.installedDevices[deviceId] || null;
    const shouldRefreshDevice = !previous || now - Number(previous.lastSeen || 0) >= HEARTBEAT_WRITE_INTERVAL_MS || event !== "heartbeat";
    if (shouldRefreshDevice) {
      state.installedDevices[deviceId] = {
        firstSeen: Number(previous?.firstSeen || now), lastSeen: now,
        appVersion, country,
      };
    } else if (previous) {
      // Retain current metadata without rewriting the device record for every frequent heartbeat.
      previous.appVersion = appVersion || previous.appVersion;
      previous.country = country || previous.country;
    }
    state.activeDevices[deviceId] = now;
    const dayList = Array.isArray(state.dailyActive[today]) ? state.dailyActive[today] : [];
    if (!dayList.includes(deviceId)) state.dailyActive[today] = [...dayList, deviceId];

    if (event === "app_first_open" && !previous) {
      state.installsByDay[today] = Number(state.installsByDay[today] || 0) + 1;
      // Count one first-open registration per stable installation ID, regardless of APK source.
    } else if (event === "app_update") {
      state.totalUpdates = Number(state.totalUpdates || 0) + 1;
      state.updatesByVersion[appVersion] = Number(state.updatesByVersion[appVersion] || 0) + 1;
    } else if (event === "download_success") {
      state.totalDownloads = Number(state.totalDownloads || 0) + 1;
      state.downloadsByDay[today] = Number(state.downloadsByDay[today] || 0) + 1;
      const platform = String(meta.platform || body.platform || "Other").trim().slice(0, 40) || "Other";
      state.platforms[platform] = Number(state.platforms[platform] || 0) + 1;
    } else if (event === "message_viewed" && meta.messageId) {
      const id = String(meta.messageId).slice(0, 100);
      const list = Array.isArray(state.messageViews[id]) ? state.messageViews[id] : [];
      if (!list.includes(deviceId)) state.messageViews[id] = [...list, deviceId];
    } else if (event === "ad_viewed" && meta.adKey) {
      const id = String(meta.adKey).slice(0, 100);
      state.adViews[id] = Number(state.adViews[id] || 0) + 1;
    } else if (event === "ad_clicked" && meta.adKey) {
      const id = String(meta.adKey).slice(0, 100);
      state.adClicks[id] = Number(state.adClicks[id] || 0) + 1;
    }
  }

  state.processedEvents[eventId] = now;
  trimOldData(state, now);
  state.updatedAt = new Date(now).toISOString();
  try {
    // Single KV write per accepted event. Client-side outbox batches retries and the server deduplicates IDs.
    await kv.put(STATE_KEY, JSON.stringify(state));
    return json({ ok: true });
  } catch {
    return json({ ok: false, error: "Unable to persist telemetry" }, 503);
  }
}
