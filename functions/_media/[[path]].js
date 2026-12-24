/**
 * C–Hue 媒体函数（Cloudflare Pages Functions，路由 /_media/*）
 * 为什么不用独立 Worker 的 workers.dev：实测国内网络对 *.workers.dev 存在 DNS 污染；
 * 挂在 Pages 同域的 /_media/* 只依赖 c-hue.pages.dev 一个域名，且无需 CORS 跨域。
 * 绑定：MEDIA → R2 桶 c-hue-media。仅 GET/HEAD/OPTIONS；受管前缀 thumbs/ previews/ orig/。
 */
const ALLOWED_ORIGINS = new Set([
  "https://c-hue.pages.dev",
  "https://c-hue-gallery.pages.dev",
  "https://charleshsx.github.io",
]);
const ALLOWED_HOSTS = new Set([
  "c-hue.pages.dev",
  "c-hue-gallery.pages.dev",
  "charleshsx.github.io",
]);
const PREFIXES = ["thumbs/", "previews/", "orig/"];
const MIME = { webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };
function forbidden(msg) { return new Response(msg || "Forbidden", { status: 403, headers: { "Cache-Control": "no-store" } }); }
function parseRange(value) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(value || "").trim());
  if (!m) return null;
  if (m[1] === "" && m[2] === "") return null;
  if (m[1] === "") return { suffix: Math.max(0, parseInt(m[2], 10)) };
  const offset = parseInt(m[1], 10);
  if (m[2] === "") return { offset };
  const end = parseInt(m[2], 10);
  if (end < offset) return null;
  return { offset, length: end - offset + 1 };
}
export async function onRequest(context) {
  const { request, env, params } = context;
  const url = new URL(request.url);
  const origin = request.headers.get("Origin") || "";
  const originOk = ALLOWED_ORIGINS.has(origin);
  if (request.method === "OPTIONS") {
    if (!originOk) return forbidden();
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": origin, "Vary": "Origin",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Range, If-None-Match",
      "Access-Control-Max-Age": "86400" } });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD, OPTIONS" } });
  }
  const raw = params.path;
  const key = (Array.isArray(raw) ? raw.join("/") : String(raw || "")).replace(/^\/+/, "");
  let decoded;
  try { decoded = decodeURIComponent(key); } catch (e) { return forbidden("Bad path"); }
  if (!PREFIXES.some((p) => decoded.startsWith(p)) || decoded.includes("..") || decoded.includes("//") || decoded.includes("\\")) {
    return new Response("Not Found", { status: 404 });
  }
  if (decoded.startsWith("orig/")) {
    const sfs = (request.headers.get("Sec-Fetch-Site") || "").toLowerCase();
    const ref = request.headers.get("Referer") || "";
    if (sfs === "cross-site") return forbidden("Hotlinking is not allowed");
    if (ref) {
      let host = "";
      try { host = new URL(ref).host; } catch (e) { return forbidden("Bad referer"); }
      if (!ALLOWED_HOSTS.has(host) && sfs !== "same-origin") return forbidden("Hotlinking is not allowed");
    }
  }
  const rangeHeader = request.headers.get("Range");
  const range = rangeHeader ? parseRange(rangeHeader) : null;
  let obj;
  try {
    obj = range ? await env.MEDIA.get(decoded, { range }) : await env.MEDIA.get(decoded);
  } catch (e) {
    if (rangeHeader) return new Response("Range Not Satisfiable", { status: 416, headers: { "Content-Range": "bytes */*" } });
    throw e;
  }
  if (!obj) return new Response("Not Found", { status: 404 });
  const ext = (decoded.split(".").pop() || "").toLowerCase();
  const headers = new Headers();
  headers.set("Content-Type", (obj.httpMetadata && obj.httpMetadata.contentType) || MIME[ext] || "application/octet-stream");
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  headers.set("ETag", obj.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  headers.set("X-Content-Type-Options", "nosniff");
  if (originOk) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
    headers.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, ETag");
  }
  let status = 200;
  if (range && obj.range) {
    const r = obj.range;
    const len = r.length != null ? r.length : Math.max(0, obj.size - r.offset);
    status = 206;
    headers.set("Content-Range", "bytes " + r.offset + "-" + (r.offset + len - 1) + "/" + obj.size);
    headers.set("Content-Length", String(len));
  } else {
    headers.set("Content-Length", String(obj.size));
  }
  if (request.method === "HEAD") return new Response(null, { status, headers });
  return new Response(obj.body, { status, headers });
}
