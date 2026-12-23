import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import worker from "../src/index.js";

function zip(files) {
  const local = [], central = []; let off = 0;
  for (const [name, body] of files) {
    const n = Buffer.from(name), d = deflateRawSync(Buffer.from(body));
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(d.length, 18); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    local.push(l, n, d); central.push(c, n); off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(off, 16);
  return Buffer.concat([...local, cd, e]);
}
function makeEnv() {
  const r2 = new Map(), kv = new Map();
  return {
    r2, TURNSTILE_SECRET_KEY: "s", TURNSTILE_SITE_KEY: "k", ADMIN_TOKEN: "a".repeat(40),
    RATE_LIMITER: { limit: async () => ({ success: true }) },
    UPLOAD_LIMITS: { get: async (k) => kv.get(k), put: async (k, v) => kv.set(k, v) },
    SITES: {
      put: async (k, v, o) => r2.set(k, { v, o }),
      get: async (k) => { const x = r2.get(k); return x && { body: x.v, json: async () => JSON.parse(x.v), writeHttpMetadata: (h) => h.set("Content-Type", x.o.httpMetadata.contentType) }; },
      list: async ({ prefix }) => ({ objects: [...r2.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
      delete: async (k) => [k].flat().forEach((x) => r2.delete(x)),
    },
  };
}
globalThis.fetch = async () => Response.json({ success: true, hostname: "x.test" });
const call = (env, path, init) => worker.fetch(new Request("https://x.test" + path, init), env);
const upload = (env, files, extra = {}) => {
  const f = new FormData();
  f.set("website", new File([zip(files)], "a.zip")); f.set("consent", extra.consent ?? "yes");
  return call(env, "/api/publish", { method: "POST", body: f, headers: extra.headers });
};

test("publish, serve sandboxed, delete only with the right key", async () => {
  const env = makeEnv();
  const res = await upload(env, [["index.html", "<h1>hi</h1>"], ["a b.css", "p{}"]]);
  assert.equal(res.status, 201);
  const { slug, deleteKey } = await res.json();
  const page = await call(env, `/s/${slug}/`);
  assert.equal(await page.text(), "<h1>hi</h1>");
  assert.match(page.headers.get("Content-Security-Policy"), /^sandbox /);
  assert.doesNotMatch(page.headers.get("Content-Security-Policy"), /allow-same-origin/);
  assert.equal((await call(env, `/s/${slug}`)).status, 308);
  assert.equal((await call(env, `/s/${slug}/a%20b.css`)).status, 200);
  const del = (key) => call(env, `/api/sites/${slug}`, { method: "DELETE", headers: { Authorization: `Bearer ${key}` } });
  assert.equal((await del("wrong")).status, 403);
  assert.equal((await del(deleteKey)).status, 200);
  assert.equal((await call(env, `/s/${slug}/`)).status, 404);
});
test("rejects hostile uploads", async () => {
  const env = makeEnv();
  assert.equal((await upload(env, [["index.html", "x"], ["../evil", "x"]])).status, 400);
  assert.equal((await upload(env, [["index.html", "x"], ["big", Buffer.alloc(30e6)]])).status, 413);
  assert.equal((await upload(env, [["sub/index.html", "x"]])).status, 400);
  assert.equal((await upload(env, [["index.html", "x"]], { consent: "no" })).status, 400);
  assert.equal((await upload(env, [["index.html", "x"]], { headers: { Origin: "null" } })).status, 403);
  assert.equal([...env.r2.keys()].length, 0);
});
test("daily cap", async () => {
  const env = makeEnv();
  for (let i = 0; i < 5; i++) assert.equal((await upload(env, [["index.html", "x"]])).status, 201);
  assert.equal((await upload(env, [["index.html", "x"]])).status, 429);
});
test("pages, headers, hidden admin, reports", async () => {
  const env = makeEnv();
  for (const p of ["/", "/privacy", "/terms", "/refund", "/report", "/manage"]) {
    const r = await call(env, p);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
  }
  const f = new FormData(); f.set("site", "s"); f.set("reason", "r"); f.set("consent", "yes");
  assert.equal((await call(env, "/api/report", { method: "POST", body: f })).status, 201);
  assert.equal((await call(env, "/api/admin/reports")).status, 404);
  const ok = await call(env, "/api/admin/reports", { headers: { Authorization: `Bearer ${env.ADMIN_TOKEN}` } });
  assert.equal((await ok.json()).reports.length, 1);
});
