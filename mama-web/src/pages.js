export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const CSS = `
:root{color-scheme:dark;--bg:#081120;--muted:#a8b5c9;--line:#24334b}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 50% -20%,#1b3a70 0,transparent 55%),var(--bg);color:#f7f9ff;font:16px/1.6 system-ui,Segoe UI,sans-serif}
a{color:#9fc0ff}.wrap{max-width:760px;margin:auto;padding:28px 20px}.brand{font-size:22px;font-weight:850;letter-spacing:.08em;color:#fff;text-decoration:none}
h1{font-size:clamp(32px,7vw,52px);line-height:1.1}.card{background:#101d31;border:1px solid var(--line);border-radius:18px;padding:22px;margin:24px 0}
label{display:block;margin:14px 0}input:not([type=checkbox]),textarea{width:100%;margin-top:6px;padding:11px;border-radius:10px;border:1px solid var(--line);background:#0c182a;color:#fff;font:inherit}
button{width:100%;border:0;border-radius:12px;padding:14px;background:#2867e9;color:#fff;font-weight:800;font-size:16px;margin-top:16px;cursor:pointer}button:disabled{opacity:.5}
.note,.result{color:var(--muted);font-size:14px;word-break:break-word}footer{color:#8d9db8;font-size:13px;padding:30px 0;border-top:1px solid var(--line)}`;

const JS = `
const out=document.querySelector('#result');
document.querySelectorAll('form[data-api]').forEach(form=>form.addEventListener('submit',async e=>{
  e.preventDefault();const btn=form.querySelector('button');btn.disabled=true;out.textContent='Working…';
  try{
    const data=new FormData(form);let url=form.dataset.api,init={method:'POST',body:data};
    if(url==='delete'){url='/api/sites/'+encodeURIComponent(data.get('slug').trim());init={method:'DELETE',headers:{Authorization:'Bearer '+data.get('key').trim()}};}
    const r=await fetch(url,init);const j=await r.json().catch(()=>({}));
    if(!r.ok)throw new Error(j.error||'Request failed');
    out.textContent=j.message||'Done.';
    if(j.url){const a=document.createElement('a');a.href=j.url;a.textContent=j.url;a.target='_blank';a.rel='noopener';
      const p=document.createElement('p');p.textContent='Delete key (save it now, it is shown only once): '+j.deleteKey;out.append(' ',a,p);}
    form.reset();
  }catch(err){out.textContent=err.message;}
  finally{btn.disabled=false;if(window.turnstile)window.turnstile.reset();}
}));`;

function footer(env) {
  const contact = [env.BUSINESS_NAME, env.BUSINESS_ADDRESS].filter(Boolean).map(esc).join(" · ");
  const email = env.CONTACT_EMAIL ? `<br>Contact: <a href="mailto:${esc(env.CONTACT_EMAIL)}">${esc(env.CONTACT_EMAIL)}</a>` : "";
  const handle = env.CONTACT_HANDLE ? `<br>Contact: ${esc(env.CONTACT_HANDLE)}` : "";
  const officer = env.GRIEVANCE_OFFICER ? `<br>Grievance officer: ${esc(env.GRIEVANCE_OFFICER)}` : "";
  return `<footer><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/refund">Refunds</a> · <a href="/report">Report a site</a> · <a href="/manage">Delete my site</a><br>${contact}${email}${handle}${officer}</footer>`;
}

export function layout(env, title, body, nonce) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} — MAMA WEB</title><meta name="description" content="Upload your website ZIP and publish it online for free.">
<style nonce="${nonce}">${CSS}</style>
<script nonce="${nonce}" src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script></head>
<body><div class="wrap"><a class="brand" href="/">MAMA WEB</a>${body}${footer(env)}</div><script nonce="${nonce}">${JS}</script></body></html>`;
}

const captcha = (env) => `<div class="cf-turnstile" data-sitekey="${esc(env.TURNSTILE_SITE_KEY)}"></div>`;
const consent = (text) => `<label><input type="checkbox" name="consent" value="yes" required> ${text}</label>`;

export const PAGES = {
  "/": (env) => ["Publish for free", `<h1>Build it. Upload it. Put it online.</h1><p>Publish a static website without buying hosting or a domain.</p>
<section class="card"><h2>Publish your website</h2><form data-api="/api/publish">
<label>Website ZIP (max 5 MB, index.html at the root)<input name="website" type="file" accept=".zip,application/zip" required></label>
${consent('I agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>, and I have the right to publish these files.')}
${captcha(env)}<button>Publish website</button></form><div id="result" class="result" aria-live="polite"></div></section>`],

  "/report": (env) => ["Report a site", `<h1>Report a site</h1><section class="card"><form data-api="/api/report">
<label>Address of the site<input name="site" required maxlength="300"></label>
<label>What is wrong?<textarea name="reason" rows="5" required maxlength="2000"></textarea></label>
<label>Your email (optional, only for a reply)<input name="email" type="email" maxlength="200"></label>
${consent('I agree that this report is stored as described in the <a href="/privacy">Privacy Policy</a>.')}
${captcha(env)}<button>Send report</button></form><div id="result" class="result" aria-live="polite"></div></section>`],

  "/manage": () => ["Delete my site", `<h1>Delete my site</h1><section class="card"><form data-api="delete">
<label>Site ID (the 10 characters after /s/)<input name="slug" required pattern="\\s*[a-f0-9]{10}\\s*"></label>
<label>Delete key<input name="key" type="password" required autocomplete="off"></label>
${consent("I understand deletion is permanent.")}<button>Delete website</button></form><div id="result" class="result" aria-live="polite"></div></section>`],

  "/privacy": () => ["Privacy Policy", `<h1>Privacy Policy</h1>
<h2>What we collect</h2><ul><li>Files you upload. They are <b>publicly visible</b> to anyone with the link.</li>
<li>Your IP address, to limit abuse. The daily upload counter expires after 24 hours.</li>
<li>If you report a site: the address, your description and your email if you give it.</li></ul>
<h2>Third parties</h2><p>Cloudflare hosts this service and runs the Turnstile security check, which processes your IP address and browser signals. We add no advertising or analytics trackers. Websites published by users may include their own.</p>
<h2>Keeping and deleting</h2><p>Uploaded files stay until you delete them with your delete key or we remove them. Reports stay until we delete them. To ask about, correct or delete your data, use the contact below.</p>`],

  "/terms": () => ["Terms", `<h1>Terms &amp; Conditions</h1><ul>
<li>No phishing, fake login or payment pages, scams, malware, adult, hateful or illegal content.</li>
<li>Publish only work you have the right to use. You are responsible for what you upload.</li>
<li>We may remove any site or block access at any time.</li>
<li>No promise that the service is always online. Keep your own copy of your files.</li></ul>`],

  "/refund": () => ["Refunds and cancellation", `<h1>Refunds &amp; Cancellation</h1><p>The service is free. We take no payments, so there is nothing to refund. You can stop at any time by <a href="/manage">deleting your site</a>.</p>`],
};
