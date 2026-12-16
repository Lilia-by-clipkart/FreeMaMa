import { db, get } from '../lib/store.js';
import { TYPES, ext } from '../lib/zip.js';

export const config = { path: ['/s/:name', '/s/:name/*'] };
// No allow-same-origin: uploaded pages cannot touch the platform. No allow-forms: harder to steal passwords.
const SAFE = { 'Content-Security-Policy': "sandbox allow-scripts allow-popups", 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const notFound = () => new Response('Site or page not found.', { status: 404, headers: SAFE });

export default async req => {
  const url = new URL(req.url);
  const [, , name, ...rest] = url.pathname.split('/');
  if (!/^[a-z0-9-]{3,30}$/.test(name || '')) return notFound();
  if (url.pathname === `/s/${name}`) return new Response(null, { status: 301, headers: { Location: `/s/${name}/` } });
  const site = await get('site/' + name);
  if (!site || site.disabled || (await get('user/' + site.owner))?.blocked) return notFound();
  let path;
  try { path = decodeURIComponent(rest.join('/')); } catch { return notFound(); }
  if (path === '' || path.endsWith('/')) path += 'index.html';
  const data = await db().get(`file/${name}/${site.version}/${path}`, { type: 'arrayBuffer' });
  if (!data) return notFound();
  return new Response(data, { headers: { ...SAFE, 'Content-Type': TYPES[ext(path)] || 'application/octet-stream' } });
};
