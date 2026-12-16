import { randomBytes, scryptSync, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { db, get, keys } from '../lib/store.js';
import { unzip, withIndex, ext, BLOCKED } from '../lib/zip.js';

export const config = { path: '/api/*' };
// New sign-ups and uploads are closed. Set to false only with written permission from the host.
const CLOSED = true;
const MAX_UPLOAD = 4 * 1024 * 1024, PER_HOUR = 30;
const RESERVED = ['admin','api','login','signup','logout','report','terms','s','www','static','help','support','none'];
const fail = (m, status = 400) => { throw Object.assign(new Error(m), { status }); };
const sha = s => createHash('sha256').update(s).digest('hex');
const same = (a, b) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));

async function secret() {
  let s = await get('secret');
  if (!s) { await db().setJSON('secret', randomBytes(32).toString('hex'), { onlyIfNew: true }); s = await get('secret'); }
  return s;
}
const sign = async v => createHmac('sha256', await secret()).update(v).digest('hex');
async function token(uid) {
  const v = `${uid}.${Date.now() + 7 * 864e5}`;
  return `${v}.${await sign(v)}`;
}
async function user(req) {
  const [uid, exp, sig] = (req.headers.get('authorization') || '').replace('Bearer ', '').split('.');
  if (!sig || !same(sig, await sign(`${uid}.${exp}`)) || Date.now() > +exp) fail('Please log in.', 401);
  const u = await get('user/' + uid);
  if (!u || u.blocked) fail('Account not available.', 403);
  return { ...u, uid };
}
async function limit(kind, who, max) {
  const k = `rate/${kind}/${sha(who)}/${Math.floor(Date.now() / 36e5)}`;
  const n = (await get(k)) || 0;
  if (n >= max) fail('Too many tries. Please wait one hour.', 429);
  await db().setJSON(k, n + 1);
}
async function wipe(prefix) { for (const k of await keys(prefix)) await db().delete(k); }
async function remove(name, owner) {
  await db().delete('site/' + name);
  await wipe(`file/${name}/`);
  await db().delete(`owner/${owner}/${name}`);
}

async function publish(req, u, ip) {
  await limit('upload', u.uid, PER_HOUR);
  await limit('uploadip', ip, PER_HOUR * 2);
  if (+req.headers.get('content-length') > MAX_UPLOAD + 100000) fail('Maximum upload is 4 MB.', 413);
  const form = await req.formData();
  const name = String(form.get('name') || ''), file = form.get('file'), update = form.get('update') === '1';
  if (!/^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/.test(name) || RESERVED.includes(name)) fail('Use 3-30 small letters, numbers or hyphens. Some names are reserved.');
  if (!file?.arrayBuffer) fail('Choose a file.');
  if (file.size > MAX_UPLOAD) fail('Maximum upload is 4 MB.', 413);
  const buf = Buffer.from(await file.arrayBuffer());
  let files;
  const base = file.name.replace(/^.*[\\/]/, '').replace(/^\.+/, '').slice(-100) || 'file';
  if (BLOCKED.includes(ext(base))) fail('App or program files are not allowed.');
  if (/\.zip$/i.test(base)) files = unzip(buf);
  else if (/\.html?$/i.test(base)) files = [{ name: 'index.html', data: buf }];
  else files = withIndex([{ name: base, data: buf }]);

  const version = randomBytes(6).toString('hex');
  const old = await get('site/' + name);
  if (update) { if (!old || old.owner !== u.uid) fail('Not your site.', 403); if (old.disabled) fail('This site is disabled.', 403); }
  else {
    if (old) fail('This name is taken.', 409);
  }
  for (let i = 0; i < files.length; i += 20) await Promise.all(files.slice(i, i + 20).map(f => db().set(`file/${name}/${version}/${f.name}`, new Uint8Array(f.data).buffer)));
  const rec = { owner: u.uid, version, updated: Date.now(), disabled: false };
  if (update) { await db().setJSON('site/' + name, rec); await wipe(`file/${name}/${old.version}/`); }
  else {
    const r = await db().setJSON('site/' + name, rec, { onlyIfNew: true });
    if (!r.modified) { await wipe(`file/${name}/${version}/`); fail('This name is taken.', 409); }
    await db().setJSON(`owner/${u.uid}/${name}`, 1);
  }
  return { name };
}

async function route(req, context) {
  const url = new URL(req.url), path = url.pathname.slice(5), m = req.method, ip = context.ip || 'unknown';
  // Uploaded pages run with a "null" origin, so they are rejected here.
  const origin = req.headers.get('origin');
  if (m !== 'GET' && origin !== url.origin) fail('Not allowed.', 403);
  if (CLOSED && m === 'POST' && (path === 'signup' || path === 'publish')) fail('New sign-ups and uploads are closed.', 403);
  const body = async () => { try { return await req.json(); } catch { fail('Bad request.'); } };

  if (m === 'POST' && (path === 'signup' || path === 'login')) {
    await limit(path, ip, path === 'signup' ? 5 : 20);
    const b = await body();
    const email = String(b.email || '').trim().toLowerCase(), password = String(b.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 100) fail('Enter a valid email.');
    if (password.length < 8 || password.length > 100) fail('Password needs 8 or more characters.');
    const uid = sha(email).slice(0, 32);
    if (path === 'signup') {
      const salt = randomBytes(16).toString('hex');
      const r = await db().setJSON('user/' + uid, { email, salt, hash: scryptSync(password, salt, 32).toString('hex') }, { onlyIfNew: true });
      if (!r.modified) fail('This email already has an account.', 409);
    } else {
      const u = await get('user/' + uid);
      const hash = scryptSync(password, u?.salt || 'x', 32).toString('hex');
      if (!u || !same(hash, u.hash)) fail('Wrong email or password.', 401);
      if (u.blocked) fail('Account blocked.', 403);
    }
    return { token: await token(uid) };
  }
  if (m === 'POST' && path === 'report') {
    await limit('report', ip, 5);
    const b = await body();
    const site = String(b.site || '').slice(0, 100), reason = String(b.reason || '').slice(0, 500);
    if (!site || !reason) fail('Fill both boxes.');
    await db().setJSON(`report/${Date.now()}-${randomBytes(4).toString('hex')}`, { site, reason });
    return { ok: true };
  }
  if (path.startsWith('admin/')) {
    await limit('admin', ip, 60);
    const key = process.env.ADMIN_KEY || '';
    if (key.length < 16 || !same(req.headers.get('x-admin-key') || '', key)) fail('Wrong admin key.', 401);
    if (m === 'GET' && path === 'admin/all') {
      const load = async p => Promise.all((await keys(p)).map(async k => ({ id: k.slice(p.length), ...(await get(k)) })));
      return { sites: await load('site/'), users: (await load('user/')).map(({ id, email, blocked }) => ({ id, email, blocked })), reports: await load('report/') };
    }
    if (m === 'POST' && path === 'admin/action') {
      const { action, id } = await body();
      if (action === 'toggle' || action === 'delete') {
        const s = await get('site/' + id); if (!s) fail('Not found.', 404);
        if (action === 'delete') await remove(id, s.owner); else await db().setJSON('site/' + id, { ...s, disabled: !s.disabled });
      } else if (action === 'block') {
        const u = await get('user/' + id); if (!u) fail('Not found.', 404);
        await db().setJSON('user/' + id, { ...u, blocked: !u.blocked });
      } else if (action === 'closeReport') await db().delete('report/' + id);
      else fail('Unknown action.');
      return { ok: true };
    }
    fail('Not found.', 404);
  }
  const u = await user(req);
  if (m === 'GET' && path === 'sites') {
    const p = `owner/${u.uid}/`;
    return { sites: await Promise.all((await keys(p)).map(async k => { const name = k.slice(p.length); return { name, ...(await get('site/' + name)), owner: undefined }; })) };
  }
  if (m === 'POST' && path === 'publish') return publish(req, u, ip);
  if (m === 'DELETE' && path.startsWith('sites/')) {
    const name = path.slice(6), s = await get('site/' + name);
    if (!s || s.owner !== u.uid) fail('Not your site.', 403);
    await remove(name, u.uid);
    return { ok: true };
  }
  fail('Not found.', 404);
}

export default async (req, context) => {
  const headers = { 'Cache-Control': 'no-store' };
  try { return Response.json(await route(req, context), { headers }); }
  catch (e) {
    if (!e.status) console.error(e);
    return Response.json({ error: e.status ? e.message : 'Something went wrong.' }, { status: e.status || 500, headers });
  }
};
