// Reading public web pages, when the user switched "Read web pages" on. Text only: no logging in, no cookies, no forms,
// no scripts run. Every address (and every redirect) goes through the Privacy Guard (purpose "web"), so internet pages
// need "Connectors allowed". Pages are capped in size and returned as plain text; main.cjs passes the text through
// the safety guard before the model sees it, because a web page is outside content.
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns');
const MAX_BYTES = 3 * 1024 * 1024;
let deps = {};   // { privacy, fetch (tests), dns (tests) }

// The address is checked again at the moment of connecting: a site that answered "public" to the Privacy Guard must
// still be public when the connection is made (otherwise a DNS answer could switch it to your router: rebinding).
function checkedLookup(expect) {
  const resolver = deps.dns || dns;
  return (host, opts, cb) => {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    resolver.lookup(host, { ...opts, all: true }, (err, list) => {
      if (err) return cb(err);
      const addresses = (Array.isArray(list) ? list : [{ address: list, family: 4 }]).filter(a => expect === 'public' ? deps.privacy.ipKind(a.address) === 'public' : true);
      if (!addresses.length) return cb(Object.assign(new Error('The site\'s address changed to one on your own network while connecting, so it was blocked.'), { code: 'EREBIND' }));
      return opts.all ? cb(null, addresses) : cb(null, addresses[0].address, addresses[0].family);
    });
  };
}
// One GET with Node's own http/https (so the check above applies), the body capped in size.
function get(url, expect) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = (u.protocol === 'https:' ? https : http).get(u, { lookup: checkedLookup(expect), timeout: 20000, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) LocalAssistant/2', Accept: 'text/html,text/plain,application/xhtml+xml;q=0.9,*/*;q=0.1' } }, (res) => {
      const chunks = []; let size = 0;
      res.on('data', (c) => { size += c.length; if (size > MAX_BYTES) { res.destroy(); return; } chunks.push(c); });
      res.on('close', () => resolve({ status: res.statusCode, statusText: res.statusMessage || '', headers: { get: (n) => { const v = res.headers[String(n).toLowerCase()]; return Array.isArray(v) ? v[0] : v || null; } }, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('The page took too long to answer.')));
    req.on('error', reject);
  });
}
function init(options) { deps = options; }

function cleanUrl(input) {
  let u;
  try { u = new URL(String(input || '').trim()); } catch { throw new Error('Give a full web address, starting with https://'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https web pages can be read.');
  if (u.username || u.password) throw new Error('Addresses with a user name or password in them are not read.');
  u.hash = '';
  return u.toString();
}
const codePoint = (n) => n > 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : '\uFFFD';   // 5.0: a code that does not exist stopped the whole page
function decode(s) {
  return s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => codePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => codePoint(parseInt(n, 16)));
}
// 5.0: these walk through the page once. The patterns they replace started again at every "<svg" or "<!--" that was
// never closed, so one page or email made of them froze the app for minutes.
const lower = (s) => s.replace(/[A-Z]+/g, (x) => x.toLowerCase());   // keeps the length, unlike toLowerCase()
function dropBlocks(html, names) {
  const low = lower(html), open = new RegExp(`<(${names.join('|')})(?![a-z0-9-])`, 'g'), never = new Set();
  let out = '', at = 0, m;
  while ((m = open.exec(low))) {
    if (never.has(m[1])) continue;
    const end = low.indexOf(`</${m[1]}`, open.lastIndex);
    if (end < 0) { never.add(m[1]); continue; }
    const close = low.indexOf('>', end);
    out += `${html.slice(at, m.index)} `;
    at = open.lastIndex = close < 0 ? low.length : close + 1;
  }
  return out + html.slice(at);
}
function dropComments(html) {
  let out = '', at = 0;
  for (;;) {
    const a = html.indexOf('<!--', at), b = a < 0 ? -1 : html.indexOf('-->', a + 4);
    if (b < 0) return out + html.slice(at);
    out += `${html.slice(at, a)} `; at = b + 3;
  }
}
// Tag patterns only see the part up to the last ">": after it no tag can end.
function inTags(html, fn) { const end = html.lastIndexOf('>') + 1; return fn(html.slice(0, end)) + html.slice(end); }
// HTML to readable text: drops scripts, styles, navigation and forms; keeps headings, paragraphs, lists and links' text.
function htmlToText(html) {
  html = String(html);
  const t0 = html.search(/<title(?=[\s>])/i), t1 = t0 < 0 ? -1 : html.indexOf('>', t0) + 1, t2 = t1 < 1 ? -1 : lower(html.slice(t1)).indexOf('</title');
  const title = decode((t2 < 0 ? '' : html.slice(t1, t1 + t2)).replace(/\s+/g, ' ').trim());
  let body = inTags(dropBlocks(dropComments(html), ['head', 'script', 'style', 'noscript', 'svg', 'nav', 'footer', 'form', 'iframe', 'template']), (h) => h
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article)[^>]*>/gi, '\n')
    .replace(/<h([1-6])[^>]*>/gi, (_, n) => '\n' + '#'.repeat(Number(n)) + ' ')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' '));
  body = decode(body).replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { title, text: body };
}
// allowLocal(url): true when the user typed this address themselves. Addresses on this computer or the local network
// are read only then: a page, an email or the model cannot point the assistant at your router or local services.
async function read(input, { maxChars = 15000, allowLocal = () => false } = {}) {
  let url = cleanUrl(input);
  let res, firstKind = null;
  for (let hop = 0; hop < 5; hop++) {
    const { kind } = await deps.privacy.check(url, 'web');
    if (firstKind === null) firstKind = kind;
    if (kind !== 'public') {
      if (hop > 0 && firstKind === 'public') { deps.privacy.record?.({ purpose: 'web', destination: url, allowed: false, reason: 'A web page redirected to an address on your own network' }); throw new Error('The page tried to send me to an address on your own network. That is blocked.'); }
      if (!allowLocal(url)) { deps.privacy.record?.({ purpose: 'web', destination: url, allowed: false, reason: 'Local address not typed by you' }); throw new Error('Addresses on this computer or your local network are only read when you type the address yourself.'); }
    }
    res = deps.fetch
      ? await deps.fetch(url, { redirect: 'manual' }).then(async r => ({ status: r.status, statusText: r.statusText, headers: r.headers, text: (await r.text()).slice(0, MAX_BYTES) }))
      : await get(url, kind === 'public' ? 'public' : 'local');
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { url = cleanUrl(new URL(res.headers.get('location'), url).toString()); continue; }
    break;
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`The page answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`);
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (type && !/text\/|html|xml|json/.test(type)) throw new Error(`That address is not a web page (${type.split(';')[0]}). Download it yourself and attach it instead.`);
  const raw = res.text;
  const page = /html|xml/.test(type) || /<html|<body|<p[\s>]/i.test(raw.slice(0, 2000)) ? htmlToText(raw) : { title: '', text: raw.trim() };
  return { url, title: page.title, text: page.text.slice(0, maxChars), truncated: page.text.length > maxChars, chars: page.text.length };
}

module.exports = { init, read, cleanUrl, htmlToText, dropBlocks, dropComments, inTags, checkedLookup };
