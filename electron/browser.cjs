// 3.8: the built-in browser. A Browser page with tabs (<webview> guests in their own profile, "persist:browser",
// never your Chrome and never the app's own session), and tools the assistant may use when Settings → Actions →
// "Use the built-in browser" is on.
//   - Every address goes through the rules here: no file:, chrome: or other schemes; Strict offline blocks it all;
//     addresses on this computer or your network only when you typed them yourself (a page cannot reach your router);
//     the assistant may go to an internet page only with Privacy "Connectors allowed" (its address could carry chat
//     text), you may always (except in Strict). Every page opened is written to the privacy log.
//   - No permissions (camera, microphone, location, notifications…), no downloads, pop-ups become tabs.
//   - The assistant reads a page as text plus a numbered list of what can be used on it. Clicking a link, scrolling and
//     typing are free; a click that sends, submits, posts, signs up, deletes or confirms asks you first, with a picture
//     of the page and the spot. Paying stays locked, and password, card, bank and one-time-code fields are never typed
//     in: you do those yourself in the page. Page text is outside content (main.cjs checks it for hidden instructions).
const PARTITION = 'persist:browser';
const WORLD = 1717;   // an isolated world for our page scripts: the page's own scripts cannot see or change them
let deps = {};        // { privacy, sensitive(text), send(channel, value), approve(request) }
const tabs = new Map();          // tabId -> { id, wc }
const typedHosts = new Set();    // hosts you typed yourself (address bar, or your own words in a chat)
const pending = new Map();       // new-tab requests from the assistant, waiting for the page to make the tab
let activeTab = null;
let configured = false;

function init(options) { deps = { ...deps, ...options }; }

// ---------- addresses ----------
function cleanUrl(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('Give a web address.');
  if (/^about:blank$/i.test(s)) return 'about:blank';
  if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) s = (/^(localhost|127\.|\[::1\]|10\.|192\.168\.)/i.test(s) ? 'http://' : 'https://') + s;
  let u;
  try { u = new URL(s); } catch { throw new Error('That is not a web address.'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https pages open in the built-in browser.');
  if (u.username || u.password) throw new Error('Addresses with a user name or password in them are not opened.');
  return u.toString();
}
// What the address bar does with what you typed: an address, or words to search for (DuckDuckGo, your own search).
function fromAddressBar(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  if (/\s/.test(s) || (!/[.:/]/.test(s) && !/^localhost$/i.test(s))) return `https://duckduckgo.com/?q=${encodeURIComponent(s)}`;
  return cleanUrl(s);
}
const hostOf = (url) => { try { return new URL(url).host.toLowerCase(); } catch { return ''; } };
function typed(url) { const h = hostOf(url); if (h) typedHosts.add(h); return h; }
// Hosts named in your own words in a chat (not in attached files), so "open http://192.168.1.10" works.
function typedIn(text) {
  const own = String(text || '').replace(/<file name="[^"]*">[\s\S]*?<\/file>/g, '');
  for (const m of own.matchAll(/\bhttps?:\/\/[^\s<>"')]+/gi)) typed(m[0]);
  for (const m of own.matchAll(/\b(localhost|127\.0\.0\.1|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(:\d+)?\b/gi)) typedHosts.add(m[0].toLowerCase());
}
// The rule for one request. kind: 'loopback' | 'private' | 'public'. Returns { allow, reason }.
function rule({ url, kind, mainFrame }) {
  let u; try { u = new URL(url); } catch { return { allow: false, reason: 'Not a web address' }; }
  if (/^(data|blob|about):$/.test(u.protocol)) return { allow: true };
  if (!/^(https?|wss?):$/.test(u.protocol)) return { allow: false, reason: `${u.protocol.replace(':', '')}: addresses are not opened in the built-in browser` };
  if (kind !== 'public') return typedHosts.has(u.host.toLowerCase()) ? { allow: true } : { allow: false, reason: mainFrame ? 'Addresses on this computer or your network open only when you type them yourself.' : 'A page tried to reach an address on this computer or your network.' };
  return { allow: true };
}

// ---------- the profile (session) ----------
function configure(ses) {
  if (configured) return;
  configured = true;
  ses.setPermissionRequestHandler((_wc, permission, callback) => { callback(permission === 'clipboard-sanitized-write'); if (permission !== 'clipboard-sanitized-write') deps.send?.('browser:notice', `A page asked for ${permission.replace(/[-_]/g, ' ')}. The built-in browser never allows that.`); });
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'clipboard-sanitized-write');
  ses.on('will-download', (_e, item) => { item.cancel(); deps.send?.('browser:notice', `Downloads are off in the built-in browser (${item.getFilename()}). Use “Open in your browser” to download it there.`); });
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|ollama-?chat[\w-]*|Ollama Chat|Overwatch)\/\S+/gi, ''));
  ses.webRequest.onBeforeRequest(async (details, callback) => {
    try {
      const mainFrame = details.resourceType === 'mainFrame';
      const tab = [...tabs.values()].find(t => t.wc.id === details.webContentsId);
      let kind = 'public';
      try { const u = new URL(details.url); if (/^(https?|wss?):$/.test(u.protocol)) kind = await deps.privacy.hostKind(u.hostname); } catch {}
      const byAssistant = !!tab?.assistantNav && mainFrame;
      const r = rule({ url: details.url, kind, mainFrame });
      if (mainFrame) {
        if (tab) tab.assistantNav = false;
        deps.privacy.record({ purpose: 'browse', destination: details.url.split('?')[0].slice(0, 200), kind, allowed: r.allow, reason: r.allow ? (byAssistant ? 'Opened by the assistant in the built-in browser' : 'Opened in the built-in browser') : r.reason });
        if (!r.allow) { if (tab) tab.lastBlocked = r.reason; deps.send?.('browser:blocked', { tabId: tab?.id || null, url: details.url, reason: r.reason }); }
      } else if (!r.allow && kind !== 'public') deps.privacy.record({ purpose: 'browse', destination: details.url.split('?')[0].slice(0, 200), kind, allowed: false, reason: r.reason });
      callback({ cancel: !r.allow });
    } catch { callback({ cancel: true }); }
  });
}
// The only <webview> the app's window may make: our profile, no preload, no Node, sandboxed, an http(s) page.
function guardAttach(webPreferences, params) {
  delete webPreferences.preload;
  Object.assign(webPreferences, { nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true, allowRunningInsecureContent: false, spellcheck: false, javascript: true, plugins: false, experimentalFeatures: false });
  if (params.partition !== PARTITION) return false;
  if (params.src && !/^(https?:|about:blank)/i.test(params.src)) return false;
  // Pop-ups are let through to setWindowOpenHandler (register), which always says no and opens a tab instead.
  delete params.preload; params.nodeintegration = undefined; params.webpreferences = undefined;
  return true;
}
function register(tabId, wc) {
  if (!wc || wc.getType?.() !== 'webview') throw new Error('Not a browser tab.');
  const id = String(tabId);
  const tab = { id, wc, assistantNav: false };
  tabs.set(id, tab);
  if (!activeTab) activeTab = id;
  wc.setWindowOpenHandler(({ url }) => { try { deps.send?.('browser:command', { op: 'new-tab', url: cleanUrl(url) }); } catch {} return { action: 'deny' }; });
  wc.on('destroyed', () => { tabs.delete(id); if (activeTab === id) activeTab = tabs.keys().next().value || null; });
  for (const [token, p] of pending) if (p.tabToken === id) { pending.delete(token); p.resolve(tab); }
  return { ok: true };
}
// Closes a tab the app opened for a job (a site test, a WhatsApp message) once the job is done.
function closeTab(tabId) { if (tabs.has(String(tabId))) deps.send?.('browser:command', { op: 'close-tab', id: String(tabId) }); }
function setActive(tabId) { if (tabs.has(String(tabId))) activeTab = String(tabId); }
function list() { return [...tabs.values()].map(t => ({ id: t.id, url: t.wc.getURL(), title: t.wc.getTitle(), active: t.id === activeTab })); }
function tabFor(tabId) {
  const id = tabId ? String(tabId) : activeTab;
  const t = id && tabs.get(id);
  if (!t || t.wc.isDestroyed()) throw new Error('No browser tab is open. Open a page first (browser_open).');
  return t;
}
async function settle(wc, ms = 10000) {
  await new Promise(r => setTimeout(r, 200));
  if (!wc.isLoading()) return;
  await new Promise(r => { const t = setTimeout(r, ms); wc.once('did-stop-loading', () => { clearTimeout(t); setTimeout(r, 150); }); });
}
// Navigating: by you (the address bar: what you type counts as typed) or by the assistant.
async function navigate(tabId, input, { byAssistant = false, fromBar = false } = {}) {
  const url = fromBar ? fromAddressBar(input) : cleanUrl(input);
  if (!url) throw new Error('Type an address.');
  if (!byAssistant) typed(url);
  const t = tabFor(tabId);
  t.assistantNav = byAssistant;
  t.lastBlocked = null;
  t.wc.loadURL(url).catch(() => {});
  await settle(t.wc);
  return { url: t.wc.getURL(), title: t.wc.getTitle(), blocked: t.lastBlocked };
}
// The assistant asks for a new tab: the Browser page makes it, then registers it here.
function newTab(url) {
  const token = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(token); reject(new Error('The Browser page did not open a tab.')); }, 10000);
    pending.set(token, { tabToken: token, resolve: (tab) => { clearTimeout(timer); resolve(tab); } });
    deps.send?.('browser:command', { op: 'new-tab', url: 'about:blank', id: token, assistant: true });
  });
}

// ---------- reading a page ----------
const COLLECT = String.raw`(() => {
  const seen = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05; };
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[contenteditable=""],[contenteditable=true]';
  const els = [...document.querySelectorAll(sel)].filter(seen).slice(0, 200);
  window.__ocRefs = els;
  const clip = (s, n = 90) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const labelOf = (el) => clip(el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText) || (el.tagName === 'INPUT' && /^(submit|button|reset)$/i.test(el.type) ? el.value : '') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || (el.querySelector && el.querySelector('img[alt]') && el.querySelector('img[alt]').alt) || el.name || el.id || '');
  const items = els.map((el, i) => {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || (tag === 'button' ? (el.form ? 'submit' : 'button') : '')).toLowerCase();
    const form = el.form || el.closest('form');
    return { ref: i + 1, tag, type, role: (el.getAttribute('role') || '').toLowerCase(), label: labelOf(el),
      href: tag === 'a' ? el.href : '', download: tag === 'a' && el.hasAttribute('download'),
      value: type === 'password' ? '' : clip(tag === 'select' ? (el.selectedOptions[0] && el.selectedOptions[0].text) : (el.isContentEditable ? el.innerText : el.value), 60),
      options: tag === 'select' ? [...el.options].slice(0, 30).map(o => clip(o.text, 40)) : undefined,
      checked: /^(checkbox|radio)$/.test(type) ? !!el.checked : undefined, disabled: !!el.disabled,
      name: clip(el.getAttribute('name'), 40), id: clip(el.id, 40), autocomplete: clip(el.getAttribute('autocomplete'), 40),
      inForm: !!form, formAction: form ? clip(form.getAttribute('action') || location.href, 200) : '', formMethod: form ? (form.getAttribute('method') || 'get').toLowerCase() : '',
      editable: tag === 'textarea' || tag === 'select' || el.isContentEditable || (tag === 'input' && !/^(submit|button|reset|image|checkbox|radio|file|hidden)$/.test(type)) };
  });
  return { url: location.href, title: document.title, text: (document.body ? document.body.innerText : '').slice(0, 30000), items,
    scrollY: Math.round(scrollY), height: Math.round(document.documentElement.scrollHeight), view: Math.round(innerHeight), frames: document.querySelectorAll('iframe').length };
})()`;
// A page script, with a time limit: a page coming back from the back-forward cache can leave a call unanswered, and
// one try more after a moment then works.
async function inPage(wc, code, gesture = false, tries = 2) {
  for (let i = 0; ; i++) {
    const timeout = new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('The page did not answer.'), { code: 'ETIMEDOUT' })), 6000));
    try { return await Promise.race([wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }], gesture), timeout]); }
    catch (e) { if (e.code !== 'ETIMEDOUT' || i + 1 >= tries) throw e; await new Promise(r => setTimeout(r, 400)); }
  }
}
async function snapshot(tabId) {
  const t = tabFor(tabId);
  if (t.wc.isLoading()) await settle(t.wc, 8000);
  const snap = await inPage(t.wc, COLLECT);
  t.items = snap.items;
  return snap;
}
function describe(it) {
  const what = it.tag === 'a' ? 'link' : it.tag === 'select' ? 'list' : it.tag === 'textarea' ? 'text box' : it.type === 'checkbox' || it.role === 'checkbox' ? 'tick box' : it.type === 'radio' || it.role === 'radio' ? 'choice' : it.editable ? (it.type === 'password' ? 'password field' : `${it.type && it.type !== 'text' ? it.type + ' ' : ''}field`) : 'button';
  const refusal = fieldRefusal(it);
  const risk = it.editable ? null : clickRisk(it);
  const bits = [`[${it.ref}] ${what}${it.label ? ` “${it.label}”` : ''}`];
  if (it.href && !/^javascript:/i.test(it.href)) bits.push(`→ ${it.href.slice(0, 120)}`);
  if (it.editable && !refusal && it.type !== 'password') bits.push(it.value ? `(now: “${it.value}”)` : '(empty)');
  if (it.options) bits.push(`options: ${it.options.join(' | ')}`);
  if (it.checked !== undefined) bits.push(it.checked ? '(ticked)' : '(not ticked)');
  if (it.disabled) bits.push('(disabled)');
  if (refusal) bits.push('— the user fills this in themselves');
  else if (risk?.level === 'locked') bits.push('— payment: the user does this themselves');
  else if (risk?.level === 'ask') bits.push('— asks the user first');
  return bits.join(' ');
}
function format(snap, { maxText = 8000, maxItems = 90 } = {}) {
  const text = String(snap.text || '').replace(/\n{3,}/g, '\n\n').trim();
  const pos = snap.height > snap.view ? `Showing ${snap.scrollY}–${snap.scrollY + snap.view} of ${snap.height} pixels (browser_scroll for more).` : '';
  return [`Page: ${snap.title || '(no title)'}`, `Address: ${snap.url}`, pos, snap.frames ? `(${snap.frames} embedded frame(s) on the page are not read.)` : '',
    `Text:\n${text.slice(0, maxText)}${text.length > maxText ? `\n…[${text.length - maxText} more characters]` : ''}`,
    `Things on the page you can use yourself (by number: browser_type into a field, with submit: true to search or send; browser_click for links and buttons; the numbers change when the page changes):\n${snap.items.slice(0, maxItems).map(describe).join('\n') || '(none)'}${snap.items.length > maxItems ? `\n…and ${snap.items.length - maxItems} more further down` : ''}`
  ].filter(Boolean).join('\n');
}

// ---------- what may be done ----------
const PAY = /\b(pay(\s+now)?|payment|checkout|check\s+out|place\s+(your\s+|my\s+)?order|buy(\s+now)?|purchase|complete\s+(the\s+)?(order|purchase)|confirm\s+(and\s+)?pay|send\s+money|transfer\s+(money|funds)|donate|top\s+up|withdraw|deposit)\b/i;
const OUTWARD = /\b(send|submit|post|publish|reply|comment|tweet|share|sign\s*up|register|create\s+(an\s+)?account|join|delete|remove|confirm|save|apply|book|reserve|order|add\s+to\s+(cart|basket|bag)|subscribe|unsubscribe|accept|agree|allow|upload|log\s*in|sign\s*in|log\s*out|sign\s*out|continue|next|follow|like|vote|report|invite|update|change|cancel\s+(my\s+)?(subscription|account|order))\b/i;
// A click: 'free' (links, tabs, opening menus), 'ask' (it sends, submits, posts, signs up, deletes, confirms…) or
// 'locked' (paying).
function clickRisk(it) {
  const words = `${it.label || ''} ${it.name || ''} ${it.id || ''}`;
  const target = `${it.href || ''} ${it.formAction || ''}`;
  if (PAY.test(words) || /\/(checkout|payment|pay)(\/|\?|$)|paypal\.com|payfast\.co|stripe\.com\/pay|ozow\.com|yoco\.com/i.test(target)) return { level: 'locked', why: 'It looks like a payment. Paying is always done by you, in the page.' };
  if (it.download) return { level: 'ask', why: 'It downloads a file (downloads are off; it may only open the link).' };
  const submits = (it.tag === 'button' && it.inForm && (it.type === 'submit' || !it.type)) || (it.tag === 'input' && /^(submit|image)$/.test(it.type));
  if (submits) return { level: 'ask', why: `It submits a form${it.formMethod === 'post' ? ' (sends what is in it)' : ''}.` };
  if (it.tag !== 'a' && OUTWARD.test(words)) return { level: 'ask', why: `“${it.label || it.name}” may send, save or change something.` };
  if (it.tag === 'a' && OUTWARD.test(it.label || '') && /\b(delete|remove|log\s*out|sign\s*out|unsubscribe|confirm|accept|cancel)\b/i.test(it.label || '')) return { level: 'ask', why: `“${it.label}” may change something.` };
  return { level: 'free' };
}
const SECRET_FIELD = /\b(pass(word|code|phrase)?|pwd|pin|otp|one.?time|2fa|mfa|verification.?code|security.?code|auth.?code|cvv|cvc|csc|card.?(number|no)|cc.?(num|number)|expir(y|ation|es)?|iban|swift|bic|routing|sort.?code|account.?(number|no)|acc.?no|ssn|social.?security|tax.?id|id.?number|passport|identity.?number)\b/i;
// A field the assistant never types in: passwords, codes, card and bank details, identity numbers.
function fieldRefusal(it) {
  if (it.type === 'password') return 'It is a password field: you type passwords yourself, in the page.';
  if (/(cc-|current-password|new-password|one-time-code)/i.test(it.autocomplete || '')) return 'It asks for a password, a code or card details: you fill that in yourself, in the page.';
  if (SECRET_FIELD.test(`${it.label || ''} ${it.name || ''} ${it.id || ''}`.replace(/[_-]+/g, ' '))) return `“${it.label || it.name}” asks for a password, a code, card or bank details or an identity number: you fill that in yourself, in the page.`;
  return '';
}
function itemFor(t, ref) {
  const n = Number(ref);
  const it = (t.items || []).find(i => i.ref === n);
  if (!it) throw new Error(`There is no number ${ref} on the page as last read. Read the page again (browser_read).`);
  return it;
}
// While you are asked about a click, the tab shows behind the question even when you are in the chat (so it can be
// pictured, and you see the page itself); it goes back out of sight afterwards.
const peek = async (on) => { deps.send?.('browser:command', { op: 'peek', on }); if (on) await new Promise(r => setTimeout(r, 450)); };
// A page with no background of its own is see-through; on a JPEG that turns black. Put it on white first.
function onWhite(img, size) {
  const { nativeImage } = require('electron');
  const px = Buffer.from(img.toBitmap());
  for (let i = 0; i < px.length; i += 4) { const a = px[i + 3]; if (a === 255) continue; const k = 255 - a; px[i] = Math.round(px[i] + k); px[i + 1] = Math.round(px[i + 1] + k); px[i + 2] = Math.round(px[i + 2] + k); px[i + 3] = 255; }
  return nativeImage.createFromBitmap(px, { width: size.width, height: size.height }).toJPEG(80);
}
async function picture(t, it) {
  await peek(true);
  const pos = await inPage(t.wc, `(() => { const el = (window.__ocRefs || [])[${it.ref - 1}]; if (!el || !el.isConnected) return null; el.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, dpr: devicePixelRatio }; })()`);
  if (!pos) { await peek(false); throw new Error('That part of the page changed. Read the page again (browser_read).'); }
  try {
    // A tab out of sight (you are in the chat) may never paint: then the approval goes without a picture.
    let img = null;
    for (let i = 0; i < 2 && (!img || img.isEmpty()); i++) { try { t.wc.invalidate(); } catch {} img = await Promise.race([t.wc.capturePage(), new Promise(r => setTimeout(() => r(null), 2500))]); }
    if (!img || img.isEmpty()) return { pos };
    const size = img.getSize();
    const scale = size.width / Math.max(1, (await inPage(t.wc, 'innerWidth')));
    return { pos, capture: { image: onWhite(img, size).toString('base64'), width: size.width, height: size.height }, x: Math.round(pos.x * scale), y: Math.round(pos.y * scale) };
  } catch { return { pos }; }
}
// Each returns a short line for the assistant, then the page as it is now.
async function click(tabId, ref, approve) {
  const t = tabFor(tabId);
  const it = itemFor(t, ref);
  if (it.disabled) throw new Error('That button is disabled on the page.');
  const risk = clickRisk(it);
  if (risk.level === 'locked') { deps.privacy.record({ purpose: 'action', destination: t.wc.getURL().split('?')[0], allowed: false, reason: `Refused in the built-in browser: ${it.label || 'a payment'}` }); return { refused: `${risk.why} Tell the user the page is ready in the Browser tab for them to finish.` }; }
  if (risk.level === 'ask') {
    const shot = await picture(t, it);
    const ok = await approve({ kind: 'browser', title: `Click “${(it.label || it.name || 'this').slice(0, 60)}” in the browser`, summary: `${risk.why}\nOn ${t.wc.getURL().slice(0, 160)}`, preview: describe(it), risk: it.formMethod === 'post' || /delete|remove/i.test(it.label) ? 'high' : 'medium', capture: shot.capture, x: shot.x, y: shot.y }).finally(() => peek(false));
    if (!ok) return { declined: true };
  }
  const r = await inPage(t.wc, `(() => { const el = (window.__ocRefs || [])[${it.ref - 1}]; if (!el || !el.isConnected) return 'gone'; el.scrollIntoView({ block: 'center' }); if (el.focus) el.focus(); el.click(); return 'ok'; })()`, true);
  if (r === 'gone') throw new Error('That part of the page changed. Read the page again (browser_read).');
  await settle(t.wc);
  return { done: `Clicked ${describe(it).replace(/ — .*$/, '')}.`, asked: risk.level === 'ask' };
}
async function type(tabId, ref, text, { submit = false } = {}, approve) {
  const t = tabFor(tabId);
  const it = itemFor(t, ref);
  if (!it.editable) throw new Error('That is not a field to type in. Use browser_click for buttons and links.');
  const refusal = fieldRefusal(it);
  if (refusal) { deps.privacy.record({ purpose: 'action', destination: t.wc.getURL().split('?')[0], allowed: false, reason: `Not typed in the built-in browser: ${it.label || it.name || 'a sensitive field'}` }); return { refused: `${refusal} Tell the user which field to fill in.` }; }
  const value = String(text ?? '').slice(0, 5000);
  const sensitive = deps.sensitive?.(value);
  if (sensitive) return { refused: sensitive };
  // 5.0: Enter in a payment form pays just like its button does, so it is refused in the same way.
  if (submit) {
    const button = (t.items || []).find(x => !x.editable && x.inForm && it.inForm && x.formAction === it.formAction && clickRisk(x).level === 'locked');
    const pays = button ? clickRisk(button) : clickRisk({ formAction: it.formAction });
    if (pays.level === 'locked') {
      deps.privacy.record({ purpose: 'action', destination: t.wc.getURL().split('?')[0], allowed: false, reason: 'Refused in the built-in browser: sending a payment form' });
      return { refused: `${pays.why} Nothing was typed or sent. Tell the user the page is ready in the Browser tab for them to finish.` };
    }
  }
  if (submit) {
    const shot = await picture(t, it);
    const ok = await approve({ kind: 'browser', title: 'Fill in and send this form in the browser', summary: `Types into ${describe(it).replace(/ — .*$/, '')}, then presses Enter, which sends the form${it.formAction ? ` to ${it.formAction.slice(0, 120)}` : ''}.\nOn ${t.wc.getURL().slice(0, 160)}`, preview: value, risk: 'medium', capture: shot.capture, x: shot.x, y: shot.y }).finally(() => peek(false));
    if (!ok) return { declined: true };
  }
  const r = await inPage(t.wc, `(() => {
    const el = (window.__ocRefs || [])[${it.ref - 1}]; if (!el || !el.isConnected) return 'gone';
    const v = ${JSON.stringify(value)};
    el.scrollIntoView({ block: 'center' }); if (el.focus) el.focus();
    if (el.tagName === 'SELECT') {
      const o = [...el.options].find(o => o.text.trim().toLowerCase() === v.trim().toLowerCase() || o.value === v) || [...el.options].find(o => o.text.toLowerCase().includes(v.trim().toLowerCase()));
      if (!o) return 'nooption'; el.value = o.value;
    } else if (el.isContentEditable) { el.textContent = v; }
    else { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); }
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    if (${submit ? 'true' : 'false'}) {
      const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
      const go = el.dispatchEvent(new KeyboardEvent('keydown', opts)); el.dispatchEvent(new KeyboardEvent('keyup', opts));
      if (go && el.form) { if (el.form.requestSubmit) el.form.requestSubmit(); else el.form.submit(); }
    }
    return 'ok';
  })()`, true);
  if (r === 'gone') throw new Error('That part of the page changed. Read the page again (browser_read).');
  if (r === 'nooption') throw new Error(`“${value}” is not one of the options: ${(it.options || []).join(', ')}.`);
  if (submit) await settle(t.wc);
  return { done: submit ? `Typed into ${it.label || 'the field'} and sent the form.` : `Typed into ${it.label || 'the field'}${it.tag === 'select' ? ` (chose “${value}”)` : ''}. Nothing is sent until a button is pressed.`, asked: submit };
}
async function scroll(tabId, direction = 'down') {
  const t = tabFor(tabId);
  await inPage(t.wc, `window.scrollBy({ top: ${direction === 'up' ? -1 : 1} * Math.round(innerHeight * 0.85), behavior: 'instant' })`);
  await new Promise(r => setTimeout(r, 250));
}
async function back(tabId) {
  const t = tabFor(tabId);
  const h = t.wc.navigationHistory;
  if (!(h ? h.canGoBack() : t.wc.canGoBack())) throw new Error('There is no page to go back to.');
  t.assistantNav = true;
  if (h) h.goBack(); else t.wc.goBack();
  await settle(t.wc);
}
async function clearData(ses) {
  await ses.clearStorageData();
  await ses.clearCache();
  typedHosts.clear();
  return { ok: true };
}

module.exports = { peek, inPage, closeTab, PARTITION, init, configure, guardAttach, register, setActive, list, tabFor, navigate, newTab, snapshot, format, describe, click, type, scroll, back, clearData, cleanUrl, fromAddressBar, typed, typedIn, rule, clickRisk, fieldRefusal, _typedHosts: typedHosts };
