const $ = s => document.querySelector(s);
let key = '';
async function api(path, body) {
  const r = await fetch('/api/admin/' + path, { method: body ? 'POST' : 'GET', headers: { 'x-admin-key': key }, body: body && JSON.stringify(body) });
  const d = await r.json(); if (!r.ok) throw new Error(d.error); return d;
}
const act = (label, action, id) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => confirm(label + '?') && api('action', { action, id }).then(load).catch(e => $('#msg').textContent = e.message); return b; };
const card = (text, ...buttons) => { const c = document.createElement('div'); c.className = 'card'; c.append(text, ...buttons); return c; };
const title = t => Object.assign(document.createElement('h3'), { textContent: t });
async function load() {
  const d = await api('all'); $('#key').hidden = true; $('#msg').textContent = '';
  $('#data').replaceChildren(title('Reports'), ...d.reports.map(r => card(`${r.site}: ${r.reason}`, act('Close report', 'closeReport', r.id))),
    title('Sites'), ...d.sites.map(s => card(`/s/${s.id}/ ${s.disabled ? '(disabled)' : ''}`, act(s.disabled ? 'Enable' : 'Disable', 'toggle', s.id), act('Delete', 'delete', s.id))),
    title('Users'), ...d.users.map(u => card(`${u.email} ${u.blocked ? '(blocked)' : ''}`, act(u.blocked ? 'Unblock' : 'Block', 'block', u.id))));
}
$('#key').onsubmit = e => { e.preventDefault(); key = e.target.elements.key.value; load().catch(err => $('#msg').textContent = err.message); };
