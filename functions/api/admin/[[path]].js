import { isValidAdminSession } from "../../lib/adminSession.js";
const OWNER = "Adnan20262027";
const REPO = "adnan-video-site";
const BRANCH = "main";
const FILE_PATH = "public/control.json";
const COOKIE = "adnan_admin_session";
const SESSION_SECONDS = 12 * 60 * 60;

function response(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers } });
}
function b64url(bytes) {
  let binary = "";
  for (const b of new Uint8Array(bytes)) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function sign(value, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}
async function createSession(secret) {
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS, nonce: crypto.randomUUID() })));
  return `${payload}.${await sign(payload, secret)}`;
}
function sameOrigin(request) {
  const origin = request.headers.get("Origin");
  return !origin || origin === new URL(request.url).origin;
}
async function githubRequest(env, method, body) {
  if (!env.GITHUB_TOKEN) throw new Error("Cloudflare secret GITHUB_TOKEN is not configured");
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${FILE_PATH}?ref=${BRANCH}`;
  const headers = { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "AdnanVideoAdmin/1.0" };
  const res = await fetch(url, { method, headers: { ...headers, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return response({ error: data.message || `GitHub returned HTTP ${res.status}`, status: res.status }, res.status);
  if (method === "GET") {
    if (!data.content || !data.sha) return response({ error: "GitHub response missing content or SHA" }, 502);
    const binary = Uint8Array.from(atob(data.content.replace(/\s/g, "")), (c) => c.charCodeAt(0));
    const text = new TextDecoder().decode(binary);
    let control;
    try { control = JSON.parse(text); } catch { return response({ error: "control.json contains invalid JSON" }, 502); }
    return response({ control, sha: data.sha });
  }
  return response({ ok: true, sha: data.content?.sha || "", commit: data.commit?.sha || "" });
}

export async function onRequest({ request, env, params }) {
  const pathParts = Array.isArray(params?.path) ? params.path : [params?.path].filter(Boolean);
  const action = pathParts.join("/");
  if (!sameOrigin(request)) return response({ error: "Origin not allowed" }, 403);
  if (!env.ADMIN_PASSWORD || !env.ADMIN_SESSION_SECRET) return response({ error: "Set ADMIN_PASSWORD and ADMIN_SESSION_SECRET in Cloudflare Pages secrets" }, 503);

  if (action === "login" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return response({ error: "Invalid JSON" }, 400); }
    const supplied = String(body.password || "");
    if (supplied.length < 10 || supplied !== env.ADMIN_PASSWORD) return response({ error: "كلمة المرور غير صحيحة" }, 401);
    const session = await createSession(env.ADMIN_SESSION_SECRET);
    return response({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=${session}; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=${SESSION_SECONDS}` });
  }
  if (action === "logout" && request.method === "POST") {
    return response({ ok: true }, 200, { "Set-Cookie": `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/api/admin; Max-Age=0` });
  }
  if (action === "session" && request.method === "GET") {
    return response({ authenticated: await isValidAdminSession(request, env.ADMIN_SESSION_SECRET) });
  }

  if (!(await isValidAdminSession(request, env.ADMIN_SESSION_SECRET))) return response({ error: "انتهت جلسة الدخول، سجل الدخول مجدداً" }, 401);
  if (action === "control" && request.method === "GET") return githubRequest(env, "GET");
  if (action === "control" && request.method === "PUT") {
    let body;
    try { body = await request.json(); } catch { return response({ error: "Invalid JSON" }, 400); }
    if (!body.control || typeof body.control !== "object" || Array.isArray(body.control)) return response({ error: "Invalid control object" }, 400);
    const pretty = JSON.stringify(body.control, null, 2) + "\n";
    if (pretty.length > 100000) return response({ error: "control.json is too large" }, 413);
    const utf8 = new TextEncoder().encode(pretty);
    let binary = "";
    for (const byte of utf8) binary += String.fromCharCode(byte);
    const payload = {
      message: String(body.message || "Update public/control.json via Adnan Video Admin").slice(0, 180),
      content: btoa(binary),
      sha: String(body.sha || ""), branch: BRANCH,
    };
    if (!payload.sha) return response({ error: "Missing current file SHA; refresh control.json before publishing" }, 409);
    return githubRequest(env, "PUT", payload);
  }
  return response({ error: "Not found" }, 404);
}
