export async function onRequestGet({ params, request }) {
  const arch = String(params.arch || "").toLowerCase();
  const controlUrl = new URL("/public/control.json", request.url).toString();
  let control = {};
  try {
    const res = await fetch(controlUrl, { cf: { cacheTtl: 10 } });
    if (res.ok) control = await res.json();
  } catch {}

  const targetUrl = arch === "arm32"
    ? (control.apk_url_arm32 || "https://github.com")
    : (control.apk_url_arm64 || "https://github.com");

  const filename = arch === "arm32" ? "Adnan-Video-armeabi-v7a.apk" : "Adnan-Video-arm64-v8a.apk";
  const upstream = await fetch(targetUrl, {
    headers: { "User-Agent": "AdnanVideoSite/1.0" },
    redirect: "follow",
  });

  if (!upstream.ok || !upstream.body) {
    return Response.redirect(targetUrl, 302);
  }

  const headers = new Headers();
  headers.set("Content-Type", "application/vnd.android.package-archive");
  headers.set("Content-Disposition", `attachment; filename="${filename}"`);
  headers.set("Cache-Control", "no-store");
  const len = upstream.headers.get("Content-Length");
  if (len) headers.set("Content-Length", len);

  return new Response(upstream.body, { status: 200, headers });
}
