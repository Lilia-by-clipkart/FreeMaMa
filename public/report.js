document.querySelector('#rep').onsubmit = async e => {
  e.preventDefault();
  const r = await fetch('/api/report', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
  document.querySelector('#msg').textContent = r.ok ? 'Thank you. Report sent.' : (await r.json()).error;
  if (r.ok) e.target.reset();
};
