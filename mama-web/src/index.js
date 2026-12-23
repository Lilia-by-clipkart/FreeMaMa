import { readZip, ZipError } from "./zip.js";
import { layout, PAGES } from "./pages.js";

const MIME = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff", ".woff2": "font/woff2", ".pdf": "application/pdf",
};
const SLUG = /^[a-f0-9]{10}$/;
const BASE_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};
// "sandbox" without allow-same-origin: uploaded scripts cannot act as this domain.
const SITE_CSP = "sandbox allow-scripts allow-forms allow-popups; default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...BASE_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const fail = (error, status) => json({ ok: false, error }, status);
const text = (body, status = 200) => new Response(body, { status, headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
const clientIp = (request) => request.headers.get("CF-Connecting-IP") || "unknown";
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));

// Both sides are hashed first, so comparison time does not reveal the secret.
const sameSecret = async (a, b) => (await sha256(a)) === (await sha256(b));
const bearer = (request) => (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
async function isAdmin(request, env) {
  return Boolean(env.ADMIN_TOKEN && env.ADMIN_TOKEN.length >= 32 && await sameSecret(bearer(request), env.ADMIN_TOKEN));
}

// Rejects oversized bodies BEFORE they are parsed.
async function readForm(request, maxBytes) {
  const declared = Number(request.headers.get("Content-Length"));
  if (declared > maxBytes) throw new ZipError("Upload is too large.", 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body || []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new ZipError("Upload is too large.", 413);
    chunks.push(chunk);
  }
  try {
    return await new Response(new Blob(chunks), { headers: { "Content-Type": request.headers.get("Content-Type") || "" } }).formData();
  } catch { throw new ZipError("Invalid form data.", 400); }
}

async function checkTurnstile(form, env, request) {
  if (!env.TURNSTILE_SECRET_KEY) return false;
  const body = new FormData();
  body.append("secret", env.TURNSTILE_SECRET_KEY);
  body.append("response", String(form.get("cf-turnstile-response") || ""));
  body.append("remoteip", clientIp(request));
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  const data = await r.json();
  return data.success === true && data.hostname === new URL(request.url).hostname;
}

function safePath(name) {
  const p = name.replace(/\\/g, "/");
  if (!p || p.length > 300 || p.startsWith("/") || /[\u0000-\u001f]/.test(p)) return null;
  if (p.split("/").some((x) => x === "" || x === "." || x === "..")) return null;
  return p;
}

async function publish(request, env) {
  const maxZip = Number(env.MAX_ZIP_BYTES || 5242880);
  const form = await readForm(request, maxZip + 65536);
  const file = form.get("website");
  if (form.get("consent") !== "yes") return fail("Please accept the Terms and Privacy Policy.", 400);
  if (!(file instanceof File)) return fail("Choose a ZIP file first.", 400);
  if (!file.name.toLowerCase().endsWith(".zip")) return fail("Only ZIP files are accepted.", 400);
  if (file.size > maxZip) return fail("ZIP is too large.", 413);
  if (!await checkTurnstile(form, env, request)) return fail("Please complete the security check and try again.", 403);

  const key = `upload:${await sha256(clientIp(request))}`;
  const count = Number(await env.UPLOAD_LIMITS.get(key) || "0");
  if (count >= 5) return fail("Daily upload limit reached. Try again tomorrow.", 429);
  await env.UPLOAD_LIMITS.put(key, String(count + 1), { expirationTtl: 86400 });

  const entries = await readZip(new Uint8Array(await file.arrayBuffer()), {
    maxFiles: Number(env.MAX_FILES || 100),
    maxBytes: Number(env.MAX_UNZIPPED_BYTES || 20971520),
  });
  const files = [];
  for (const [name, data] of entries) {
    const path = safePath(name);
    if (!path) return fail("ZIP contains an unsafe file path.", 400);
    files.push([path, data]);
  }
  if (!files.some(([p]) => p === "index.html")) return fail("Your ZIP must include index.html at its root.", 400);

  const slug = randomHex(5);
  const deleteKey = randomHex(24);
  // Metadata first, so a half-finished upload can still be removed by the admin.
  await env.SITES.put(`meta/${slug}`, JSON.stringify({ keyHash: await sha256(deleteKey), created: Date.now() }));
  for (const [path, data] of files) {
    await env.SITES.put(`sites/${slug}/${path}`, data, {
      httpMetadata: { contentType: MIME[path.slice(path.lastIndexOf(".")).toLowerCase()] || "application/octet-stream" },
    });
  }
  return json({ ok: true, slug, deleteKey, message: "Your website is live:", url: `${new URL(request.url).origin}/s/${slug}/` }, 201);
}

async function report(request, env) {
  const form = await readForm(request, 16384);
  const site = String(form.get("site") || "").trim().slice(0, 300);
  const reason = String(form.get("reason") || "").trim().slice(0, 2000);
  const email = String(form.get("email") || "").trim().slice(0, 200);
  if (form.get("consent") !== "yes" || !site || !reason) return fail("Fill in the form and accept the Privacy Policy.", 400);
  if (!await checkTurnstile(form, env, request)) return fail("Please complete the security check and try again.", 403);
  await env.SITES.put(`reports/${Date.now()}-${randomHex(4)}`, JSON.stringify({ site, reason, email }));
  return json({ ok: true, message: "Report received. Thank you." }, 201);
}

// Allowed for the site's owner (delete key) or the admin.
async function deleteSite(slug, request, env) {
  const meta = await env.SITES.get(`meta/${slug}`);
  const owner = meta && (await meta.json()).keyHash === await sha256(bearer(request));
  if (!owner && !await isAdmin(request, env)) return fail("Wrong site ID or delete key.", 403);
  let cursor;
  do {
    const page = await env.SITES.list({ prefix: `sites/${slug}/`, cursor });
    if (page.objects.length) await env.SITES.delete(page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  await env.SITES.delete(`meta/${slug}`);
  return json({ ok: true, message: "Website deleted. Cached copies may remain for up to 5 minutes." });
}

async function listReports(env) {
  const page = await env.SITES.list({ prefix: "reports/", limit: 100 });
  const reports = await Promise.all(page.objects.map(async (o) => ({ id: o.key, ...await (await env.SITES.get(o.key)).json() })));
  return json({ ok: true, reports, more: page.truncated });
}

async function serveSite(url, env) {
  let parts;
  try { parts = decodeURIComponent(url.pathname.slice(3)).split("/"); }
  catch { return text("Page not found.", 404); }
  const slug = parts.shift();
  if (!SLUG.test(slug)) return text("Website not found.", 404);
  if (!parts.length) return new Response(null, { status: 308, headers: { ...BASE_HEADERS, Location: `/s/${slug}/` } });
  let path = parts.join("/");
  if (!path || path.endsWith("/")) path += "index.html";
  const obj = await env.SITES.get(`sites/${slug}/${path}`);
  if (!obj) return text("Page not found.", 404);
  const headers = new Headers(BASE_HEADERS);
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=300");
  headers.set("Content-Security-Policy", SITE_CSP);
  // Sandboxed pages have a "null" origin; these public files need this to load fonts and modules.
  headers.set("Access-Control-Allow-Origin", "*");
  return new Response(obj.body, { headers });
}

function page(env, path) {
  const nonce = randomHex(16);
  const [title, body] = PAGES[path](env);
  const csp = `default-src 'none'; script-src 'nonce-${nonce}' https://challenges.cloudflare.com; style-src 'nonce-${nonce}'; frame-src https://challenges.cloudflare.com; connect-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`;
  return new Response(layout(env, title, body, nonce), {
    headers: { ...BASE_HEADERS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": csp, "X-Frame-Options": "DENY" },
  });
}

async function route(request, env) {
  const url = new URL(request.url);
  const { pathname } = url;
  const read = request.method === "GET" || request.method === "HEAD";

  if (read && Object.hasOwn(PAGES, pathname)) return page(env, pathname);
  if (read && pathname.startsWith("/s/")) return serveSite(url, env);
  if (read && pathname === "/health") return text("OK");

  if (pathname.startsWith("/api/")) {
    if (!env.SITES || !env.UPLOAD_LIMITS || !env.RATE_LIMITER) return fail("Platform setup incomplete.", 503);
    // Browsers send Origin on cross-site writes; refuse other sites (including sandboxed uploads).
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return fail("Cross-origin requests are not allowed.", 403);
    if (!(await env.RATE_LIMITER.limit({ key: clientIp(request) })).success) return fail("Too many requests. Wait a minute.", 429);

    if (request.method === "POST" && pathname === "/api/publish") return publish(request, env);
    if (request.method === "POST" && pathname === "/api/report") return report(request, env);
    const del = pathname.match(/^\/api\/sites\/([a-f0-9]{10})$/);
    if (request.method === "DELETE" && del) return deleteSite(del[1], request, env);
    // Admin routes answer 404 to everyone else.
    if (request.method === "GET" && pathname === "/api/admin/reports" && await isAdmin(request, env)) return listReports(env);
  }
  return text("Not found.", 404);
}

export default {
  async fetch(request, env) {
    try { return await route(request, env); }
    catch (error) {
      if (error instanceof ZipError) return fail(error.message, error.status);
      console.error(error);
      return fail("Something went wrong. Please try again.", 500);
    }
  },
};
