import { inflateRawSync } from 'node:zlib';
export const TYPES = { html:'text/html; charset=utf-8', htm:'text/html; charset=utf-8', css:'text/css; charset=utf-8', js:'text/javascript; charset=utf-8', mjs:'text/javascript; charset=utf-8', json:'application/json', txt:'text/plain; charset=utf-8', xml:'application/xml', svg:'image/svg+xml', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', ico:'image/x-icon', woff:'font/woff', woff2:'font/woff2', ttf:'font/ttf', mp3:'audio/mpeg', mp4:'video/mp4', pdf:'application/pdf', webmanifest:'application/manifest+json' };
for (const e of ['java','c','cpp','h','hpp','cs','py','php','rb','go','rs','kt','swift','ts','tsx','jsx','sql','sh','md','csv','yml','yaml']) TYPES[e] = 'text/plain; charset=utf-8';
// Programs that can harm a visitor's device are not allowed.
export const BLOCKED = ['exe','msi','apk','bat','cmd','com','scr','vbs','ps1','jar','dmg','ipa'];
export const MAX_FILES = 300, MAX_TOTAL = 20 * 1024 * 1024, MAX_FILE = 4 * 1024 * 1024;
export const ext = p => p.split('.').pop().toLowerCase();
const fail = m => { throw Object.assign(new Error(m), { status: 400 }); };

export function unzip(buf) {
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) fail('This is not a valid ZIP file.');
  const count = buf.readUInt16LE(e + 10);
  if (count > 1000) fail('Too many files in ZIP.');
  let p = buf.readUInt32LE(e + 16), total = 0;
  let files = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) fail('ZIP file is damaged.');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const n = buf.readUInt16LE(p + 28), x = buf.readUInt16LE(p + 30), c = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + n);
    p += 46 + n + x + c;
    if (name.endsWith('/') || name.split('/').some(s => s.startsWith('.') || s === '__MACOSX')) {
      if (name.split('/').includes('..')) fail('Unsafe file path in ZIP.');
      continue;
    }
    if (name.startsWith('/') || name.includes('\\') || name.includes('\0') || name.length > 200) fail('Unsafe file path in ZIP.');
    if (flags & 1) fail('Password protected ZIP is not allowed.');
    if (BLOCKED.includes(ext(name))) fail('App or program files are not allowed: ' + name);
    if (off + 30 > buf.length) fail('ZIP file is damaged.');
    const start = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
    const raw = buf.subarray(start, start + csize);
    let data;
    try {
      if (method === 0) data = raw;
      else if (method === 8) data = inflateRawSync(raw, { maxOutputLength: MAX_FILE });
      else fail('Unsupported ZIP type.');
    } catch (err) { fail(err.status ? err.message : 'A file is too big or damaged: ' + name); }
    total += data.length;
    if (data.length > MAX_FILE || total > MAX_TOTAL) fail('Site is too big after unzip.');
    files.push({ name, data });
    if (files.length > MAX_FILES) fail('Maximum 300 files.');
  }
  if (!files.some(f => f.name === 'index.html')) {
    const top = files[0]?.name.split('/')[0] + '/';
    if (files.length && files.every(f => f.name.startsWith(top))) files = files.map(f => ({ ...f, name: f.name.slice(top.length) }));
  }
  if (!files.length) fail('The ZIP is empty.');
  return withIndex(files);
}

export function withIndex(files) {
  if (files.some(f => f.name === 'index.html')) return files;
  const esc = s => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
  const links = files.map(f => `<li><a href="${f.name.split('/').map(encodeURIComponent).join('/')}">${esc(f.name)}</a></li>`).join('');
  return [...files, { name: 'index.html', data: Buffer.from(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Files</title><h1>Files</h1><ul>${links}</ul>`) }];
}
