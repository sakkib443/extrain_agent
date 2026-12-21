/**
 * The chat box a business puts on its own website with one <script> line.
 * It runs on someone else's page, so it lives in a shadow root, sets text only with textContent,
 * and talks only to the server it was loaded from.
 */
export const WIDGET_JS = String.raw`(() => {
  if (window.__extrainChat) return;
  window.__extrainChat = true;
  const me = document.currentScript;
  const base = new URL(me ? me.src : location.href).origin;
  const KEY = 'extrain-chat:' + base;
  let token = localStorage.getItem(KEY) || '';
  let last = 0, open = false, timer = 0, unread = 0, sending = false, config = null;

  const api = async (path, body) => {
    const res = await fetch(base + '/api/site/' + path, {
      method: body ? 'POST' : 'GET',
      headers: Object.assign({ 'x-app': '1' }, body ? { 'content-type': 'application/json' } : {}, token ? { 'x-site-token': token } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'সমস্যা হয়েছে, একটু পরে চেষ্টা করুন');
    return data;
  };

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483000';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<style>' +
    ':host{all:initial}*{box-sizing:border-box;font-family:"Hind Siliguri","Nirmala UI",system-ui,sans-serif}' +
    '.fab{width:60px;height:60px;border-radius:50%;border:0;background:var(--c);color:#fff;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.25);display:grid;place-items:center;position:relative}' +
    '.fab svg{width:28px;height:28px}.dot{position:absolute;top:-2px;right:-2px;min-width:22px;height:22px;border-radius:11px;background:#e5484d;color:#fff;font-size:12px;display:none;place-items:center;padding:0 6px;border:2px solid #fff}' +
    '.box{position:absolute;right:0;bottom:76px;width:min(370px,calc(100vw - 40px));height:min(560px,calc(100vh - 120px));background:#fff;color:#1b2429;border-radius:16px;box-shadow:0 16px 48px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden}' +
    '.box.on{display:flex}.top{background:var(--c);color:#fff;padding:14px 16px;display:flex;align-items:center;gap:10px}.top b{font-size:16px;display:block}.top small{opacity:.85;font-size:12.5px}' +
    '.x{margin-left:auto;background:none;border:0;color:#fff;font-size:24px;cursor:pointer;line-height:1;padding:4px 8px}' +
    '.list{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px;background:#f4f7f8}' +
    '.m{max-width:82%;padding:8px 12px;border-radius:14px;font-size:14.5px;line-height:1.5;white-space:pre-wrap;word-wrap:break-word}' +
    '.them{background:#fff;align-self:flex-start;border:1px solid #e2e8ea;border-bottom-left-radius:4px}.me{background:var(--c);color:#fff;align-self:flex-end;border-bottom-right-radius:4px}' +
    '.who{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:8px 10px 0;background:#fff}.who input{min-width:0}' +
    'form{display:flex;gap:8px;padding:10px;background:#fff;border-top:1px solid #e2e8ea}' +
    'input,textarea{flex:1;border:1px solid #cfd8db;border-radius:10px;padding:9px 11px;font-size:14.5px;color:#1b2429;background:#fff;resize:none;outline-color:var(--c)}' +
    '.send{border:0;background:var(--c);color:#fff;border-radius:10px;padding:0 16px;font-size:14.5px;cursor:pointer}.send:disabled{opacity:.6}' +
    '.err{color:#c4362f;font-size:13px;padding:0 12px 8px;background:#fff;display:none}.note{font-size:11.5px;color:#6b7c82;text-align:center;padding:0 10px 8px;background:#fff}' +
    '</style>' +
    '<div class="box" role="dialog" aria-label="চ্যাট"><div class="top"><div><b class="name"></b><small>সাধারণত কয়েক সেকেন্ডে উত্তর দিই</small></div><button class="x" aria-label="বন্ধ করুন">×</button></div>' +
    '<div class="list" aria-live="polite"></div><div class="who"><input class="nm" maxlength="80" placeholder="আপনার নাম (ঐচ্ছিক)"><input class="ph" maxlength="20" inputmode="tel" placeholder="ফোন (ঐচ্ছিক)"></div>' +
    '<form><textarea rows="1" maxlength="2000" placeholder="মেসেজ লিখুন…" aria-label="মেসেজ"></textarea><button class="send">পাঠান</button></form><div class="err" role="alert"></div><div class="note">উত্তর দেয় AI সহকারী, দরকারে আমাদের টিম।</div></div>' +
    '<button class="fab" aria-label="চ্যাট খুলুন"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg><span class="dot"></span></button>';
  const $ = (s) => root.querySelector(s);
  const box = $('.box'), list = $('.list'), input = $('textarea'), err = $('.err'), dot = $('.dot'), who = $('.who');

  const bubble = (who, text) => {
    const el = document.createElement('div');
    el.className = 'm ' + who;
    el.textContent = text;
    list.appendChild(el);
    list.scrollTop = list.scrollHeight;
  };
  const showError = (m) => { err.textContent = m || ''; err.style.display = m ? 'block' : 'none'; };
  const badge = () => { dot.textContent = unread > 9 ? '৯+' : String(unread).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]); dot.style.display = unread ? 'grid' : 'none'; };

  const poll = async () => {
    if (!token) return;
    try {
      const rows = await api('messages?after=' + last);
      for (const r of rows) {
        last = Math.max(last, r.id);
        bubble(r.who, r.text);
        if (r.who === 'them' && !open) unread++;
      }
      if (rows.length) who.style.display = 'none';
      badge();
    } catch (e) { /* tried again on the next round */ }
  };
  const loop = () => { clearTimeout(timer); timer = setTimeout(async () => { await poll(); loop(); }, open ? 3000 : 20000); };

  $('.fab').onclick = () => {
    open = !open;
    box.classList.toggle('on', open);
    if (open) { unread = 0; badge(); input.focus(); poll(); }
    loop();
  };
  $('.x').onclick = () => { open = false; box.classList.remove('on'); loop(); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('form').requestSubmit(); } });
  $('form').onsubmit = async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || sending) return;
    sending = true; $('.send').disabled = true; showError('');
    try {
      if (!token) { token = (await api('start', {})).token; localStorage.setItem(KEY, token); }
      const rows = await api('messages', { text, name: $('.nm').value.trim(), phone: $('.ph').value.trim(), page: location.href.slice(0, 300) });
      input.value = '';
      who.style.display = 'none';
      for (const r of rows) { if (r.id > last) { last = r.id; bubble(r.who, r.text); } }
    } catch (e2) { showError(e2.message); }
    sending = false; $('.send').disabled = false; loop();
  };

  api('config').then((c) => {
    if (!c.on) return;
    config = c;
    host.style.setProperty('--c', /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#08736d');
    root.host.style.setProperty('--c', host.style.getPropertyValue('--c'));
    $('.name').textContent = c.name;
    bubble('them', c.greeting);
    document.body.appendChild(host);
    if (token) { poll(); }
    loop();
  }).catch(() => {});
})();
`;

/** A plain page on this server for trying the chat box before putting it on the real website. */
export const WIDGET_TEST_HTML = `<!DOCTYPE html>
<html lang="bn"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>চ্যাট বক্স পরীক্ষা</title>
<style>body{font-family:"Hind Siliguri","Nirmala UI",sans-serif;max-width:40rem;margin:3rem auto;padding:0 1.25rem;color:#1b2429;line-height:1.7}code{background:#eef3f4;padding:.1rem .35rem;border-radius:4px}</style></head>
<body><h1>চ্যাট বক্স পরীক্ষা</h1><p>এটা একটা নমুনা ওয়েবসাইট। নিচে ডানদিকের গোল বাটনে চাপ দিয়ে কাস্টমারের মতো মেসেজ লিখুন। উত্তর ড্যাশবোর্ডের ইনবক্সে "ওয়েবসাইট" মাধ্যম হিসেবে দেখাবে।</p>
<p>চ্যাট বক্স বন্ধ থাকলে কিছু দেখাবে না। চালু করতে ড্যাশবোর্ডের <b>Channels</b> পেজে যান।</p>
<script src="/widget.js" async></script></body></html>`;
