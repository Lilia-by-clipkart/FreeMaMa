const $ = s => document.querySelector(s), msg = t => $('#msg').textContent = t || '';
let token = null; try { token = localStorage.getItem('t'); } catch {}
async function api(path, opt = {}) {
  let r;
  try { r = await fetch('/api/' + path, { ...opt, headers: { ...opt.headers, Authorization: 'Bearer ' + token } }); }
  catch { throw new Error('No internet or very slow. Please try again.'); }
  const d = await r.json().catch(() => ({ error: 'Server error ' + r.status }));
  if (r.status === 401 && path !== 'login') show(false);
  if (!r.ok) throw new Error(d.error);
  return d;
}
function show(on) { $('#auth').hidden = on; $('#app').hidden = !on; }
function el(tag, text, cls, click) { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; if (click) e.onclick = click; return e; }
async function load() {
  const { sites } = await api('sites'); show(true);
  $('#list').replaceChildren(...sites.map(s => {
    const c = el('div', '', 'card'), url = `${location.origin}/s/${s.name}/`;
    const a = el('a', url); a.href = url; a.target = '_blank';
    c.append(a, el('p', s.disabled ? 'Disabled by admin' : 'Live'),
      el('button', 'Copy link', 'alt', () => navigator.clipboard.writeText(url).then(() => msg('Copied.'))),
      el('button', 'Delete', 'del', () => confirm('Delete this site?') && api('sites/' + s.name, { method: 'DELETE' }).then(load).catch(e => msg(e.message))));
    return c;
  }));
}
async function enter(kind) {
  const f = $('#auth');
  const email = f.elements.email.value.trim(), password = f.elements.password.value;
  if (!email.includes('@')) return msg('Write your full email, like name@gmail.com');
  if (password.length < 8) return msg('Password needs 8 or more characters.');
  const buttons = f.querySelectorAll('button');
  buttons.forEach(b => b.disabled = true);
  msg('Please wait...');
  try {
    const d = await api(kind, { method: 'POST', body: JSON.stringify({ email, password }) });
    token = d.token; try { localStorage.setItem('t', token); } catch {}
    await load(); msg('You are logged in.');
  } catch (err) { msg(err.message); }
  finally { buttons.forEach(b => b.disabled = false); }
}
$('#auth').onsubmit = e => { e.preventDefault(); enter('login'); };
$('#out').onclick = () => { token = null; try { localStorage.removeItem('t'); } catch {} show(false); msg(); };
if (token) load().catch(e => msg(e.message));
