// Privacy log and the few fixed rules (4.1 beta 5). Before, this file held three privacy modes (Strict offline, Local
// network, Connectors allowed) and a switch per capability. The owner asked for every gate and off switch to go: a
// feature that is in the code works. What is left: every connection and outside action is written to the local log,
// GitHub and osv.dev calls go only to those hosts, and typing passwords or moving money stays with the user.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const dns = require('node:dns').promises;

// What the app may do. 'ask' shows you exactly what will happen and waits for your approval each time; 'allowed' is
// logged. The two 'blocked' lines are not switches: passwords and money are always yours.
const POLICY = {
  'ai.local': { state: 'allowed', label: 'Local AI processing (Ollama on this computer or LAN)' },
  'ai.cloud': { state: 'ask', label: 'Cloud AI models (Ollama “-cloud” models through your own Ollama sign-in; every use is logged and Auto still prefers local models)' },
  'screen.capture': { state: 'allowed', label: 'Screen capture for local analysis (asks every time)' },
  'screen.actions': { state: 'ask', label: 'Clicking, typing or opening apps on screen (asks before every action)' },
  'api.read': { state: 'allowed', label: 'Reading from APIs you configured (GET)' },
  'api.write': { state: 'ask', label: 'Changing data through APIs you configured (POST/PUT/PATCH/DELETE; asks before every request)' },
  'web.read': { state: 'ask', label: 'Reading public web pages (text only; every page logged)' },
  'web.open': { state: 'ask', label: 'Opening links in your browser (asks every time)' },
  'browser.use': { state: 'ask', label: 'The assistant using the built-in browser: opening pages, reading them, scrolling, clicking and typing (a click that sends, submits, posts or confirms asks every time; never passwords or payment details)' },
  'web.automation': { state: 'blocked', label: 'Typing passwords, codes, card or bank details on websites, and paying there (never: you do these yourself)' },
  'whatsapp.send': { state: 'ask', label: 'Sending WhatsApp messages through WhatsApp Web in the built-in browser (each one waits in Actions for your approval)' },
  'whatsapp.read': { state: 'ask', label: 'Reading your WhatsApp chat list in WhatsApp Web in the built-in browser (names, the last message and unread counts; chats are not opened, so nothing is marked read)' },
  'messages.send': { state: 'ask', label: 'Sending email through your own mail server (asks before every email)' },
  'email.read': { state: 'ask', label: 'Reading your email (IMAP, read-only; only the folders and senders you allow)' },
  'audit.osv': { state: 'ask', label: 'Checking the dependencies of your repositories against the public vulnerability database osv.dev (sends package names and versions only; every lookup logged)' },
  'github.push': { state: 'ask', label: 'Pushing work branches to GitHub and opening pull requests (asks before every push, showing the diff; never the default branch, never forced, never merged)' },
  'email.manage': { state: 'ask', label: 'Sorting and tidying your email: marking, moving, archiving, moving to Trash (asks before every change; never deletes for good)' },
  'payments.prepare': { state: 'ask', label: 'Preparing payments for you to complete yourself (the app never moves money)' },
  'transactions': { state: 'blocked', label: 'Making payments or moving money itself (never)' },
  'folder.commands': { state: 'ask', label: 'Running commands in a project folder (asks every time)' },
  'models.download': { state: 'ask', label: 'Downloading models (only when you press Download)' },
  'images.cloud': { state: 'ask', label: 'Sending photos to a hosted tagging service you added (every upload logged)' },
  'files.organise': { state: 'ask', label: 'Sorting and moving photos into folders (asks before every plan)' }
};

let logFile = null;
const recent = [];
const counters = { allowed: 0, blocked: 0 };
let writing = Promise.resolve();

function init(options) { logFile = path.join(options.dataDir, 'privacy-log.jsonl'); }
function capability(name) { return POLICY[name]?.state || 'blocked'; }
function assertCapability(name) {
  if (capability(name) !== 'blocked') return;
  record({ purpose: 'capability', destination: name, allowed: false, reason: `${POLICY[name]?.label || name}` });
  throw new PrivacyError(`${POLICY[name]?.label || name}.`);
}

class PrivacyError extends Error { constructor(message) { super(message); this.name = 'PrivacyError'; this.privacy = true; } }

// ---------- host classification ----------
function ipKind(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 127 || a === 0) return 'loopback';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return 'private';
    return 'public';
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::') return 'loopback';
    if (v.startsWith('::ffff:')) return ipKind(v.slice(7));
    if (/^f[cd]/.test(v) || /^fe[89ab]/.test(v)) return 'private';
    return 'public';
  }
  return null;
}
const hostCache = new Map();
async function hostKind(host) {
  const name = String(host || '').replace(/^\[|\]$/g, '').split('\\')[0].toLowerCase();
  if (!name) return 'public';
  if (name === 'localhost' || name.endsWith('.localhost')) return 'loopback';
  const direct = ipKind(name);
  if (direct) return direct;
  if (/\.(local|lan|internal|home\.arpa|intranet|corp)$/.test(name) || !name.includes('.')) return 'private';
  if (hostCache.has(name)) return hostCache.get(name);
  let kind = 'public';
  try {
    const addresses = await dns.lookup(name, { all: true });
    if (addresses.length && addresses.every(a => ipKind(a.address) !== 'public')) kind = addresses.every(a => ipKind(a.address) === 'loopback') ? 'loopback' : 'private';
  } catch { return kind; }   // 5.0: not remembered: a name that could not be looked up while offline stayed "public" for as long as the app ran
  hostCache.set(name, kind);
  return kind;
}

// ---------- decisions ----------
const PURPOSES = { ollama: 'Ollama, at the address you set', connector: 'A data source you added', 'docs-import': 'Documentation you asked for', 'image-cloud': 'Photo sent for tagging to a service you added', email: 'Your mail server', web: 'Web page you asked for', browser: 'Opened at your request (no chat data sent)', setup: 'Opened at your request (no chat data sent)', 'model-download': 'Opened at your request (no chat data sent)' };
async function check(target, purpose) {
  let host = target, label = target;
  try { const u = new URL(target); host = u.hostname; label = u.origin; } catch {}
  const kind = await hostKind(host);
  let allowed = false, reason = '';
  if (purpose === 'osv') { allowed = kind === 'loopback' || host === 'api.osv.dev'; reason = allowed ? 'Package names and versions checked against osv.dev (nothing else sent)' : 'The vulnerability lookup may only reach api.osv.dev.'; }
  else if (purpose === 'github') { allowed = kind === 'loopback' || ['github.com', 'api.github.com'].includes(host); reason = allowed ? 'GitHub, for the repositories you connected' : 'The GitHub function may only reach github.com and api.github.com.'; }
  // 5.0: Instagram and Facebook go through Meta's API and nowhere else.
  else if (purpose === 'meta') { allowed = kind === 'loopback' || ['graph.instagram.com', 'graph.facebook.com'].includes(host); reason = allowed ? 'Meta, for the Instagram account or Facebook Page you connected' : 'Instagram and Facebook may only reach graph.instagram.com and graph.facebook.com.'; }
  else if (PURPOSES[purpose]) { allowed = true; reason = PURPOSES[purpose]; }
  else reason = 'Unknown purpose';
  record({ purpose, destination: label, kind, allowed, reason });
  if (!allowed) throw new PrivacyError(`Blocked by Privacy Guard: ${reason}`);
  return { allowed, kind };
}
async function guardedFetch(url, options, purpose) {
  await check(url, purpose);
  return fetch(url, options);
}
function isCloudModel(model) {
  if (!model) return false;
  const name = typeof model === 'string' ? model : model.name || model.model || '';
  return /(^|[-:])cloud$/i.test(name) || /:cloud\b|-cloud\b/i.test(name) || !!(model.remote_host || model.remote_model);
}
function assertLocalModel(model) {
  if (isCloudModel(model)) record({ purpose: 'model', destination: typeof model === 'string' ? model : model.name, allowed: true, reason: 'Cloud model used: the conversation goes to Ollama\'s servers' });
}

// ---------- project-folder commands ----------
// Commands run by the user's approval could still reach the network (curl, npm install, git push…).
// This recognises the common tools by name. It is a guard against surprises, not a firewall.
const NETWORK_COMMANDS = [
  [/\b(curl|wget|aria2c)(\.exe)?\b/i, 'downloads from the internet'],
  [/\b(invoke-webrequest|invoke-restmethod|iwr|irm|start-bitstransfer|bitsadmin|new-object\s+(system\.)?net\.webclient)\b/i, 'downloads from the internet'],
  [/\bcertutil\b.*-urlcache/i, 'downloads from the internet'],
  [/\b(ssh|scp|sftp|ftp|telnet|ncat|nc|plink|pscp|rsync)(\.exe)?\s/i, 'connects to another computer'],
  [/\bgit\s+(clone|fetch|pull|push|ls-remote|remote\s+update|submodule\s+(update|sync))\b/i, 'talks to a git server'],
  [/\b(npm|pnpm|yarn|bun)\s+(install|i|add|ci|update|upgrade|publish|audit|outdated|view|info)\b/i, 'contacts a package registry'],
  [/\b(npx|pnpx|bunx)\s/i, 'may download and run a package'],
  [/\b(pip3?|pipx|uv|poetry|conda)\s+(install|download|add|update|upgrade|sync|lock)\b/i, 'contacts a package registry'],
  [/\b(python3?|py)\s+-m\s+pip\s+(install|download)\b/i, 'contacts a package registry'],
  [/\b(winget|choco|scoop)\s/i, 'installs software from the internet'],
  [/\b(dotnet\s+(restore|add\s+package|tool\s+install)|nuget\s+(install|restore))\b/i, 'contacts a package registry'],
  [/\b(cargo\s+(install|fetch|update|publish|add)|go\s+(get|install|mod\s+download))\b/i, 'contacts a package registry'],
  [/\b(gem\s+install|bundle\s+install|composer\s+(install|require|update))\b/i, 'contacts a package registry'],
  [/\bdocker\s+(pull|push|login|run|build|compose\s+(pull|up))\b/i, 'may download images'],
  [/\bollama\s+(pull|push|run)\b/i, 'may download a model'],
  [/\b(test-netconnection|ping|tracert|nslookup|resolve-dnsname)\b/i, 'tests a network connection'],
  [/https?:\/\/|\\\\[\w.-]+\\/i, 'uses a network address']
];
// Returns { network, reasons, hosts, verdict } — verdict is 'allow', or 'warn' when the command can reach the network
// (the approval then says so).
async function checkCommand(command) {
  const text = String(command || '');
  const reasons = [...new Set(NETWORK_COMMANDS.filter(([re]) => re.test(text)).map(([re, why]) => `${(text.match(re)?.[0] || '').trim().split(/\s+/).slice(0, 2).join(' ')} ${why}`))];
  if (!reasons.length) return { network: false, reasons, hosts: [], verdict: 'allow' };
  const hosts = [...new Set([...text.matchAll(/https?:\/\/([^/\s'"`:]+)/gi)].map(m => m[1]).concat([...text.matchAll(/\\\\([\w.-]+)\\/g)].map(m => m[1])))];
  return { network: true, reasons, hosts, verdict: 'warn' };
}

// ---------- audit log ----------
function record(entry) {
  const item = { time: new Date().toISOString(), ...entry };
  if (item.allowed) counters.allowed++; else counters.blocked++;
  recent.push(item);
  if (recent.length > 400) recent.shift();
  // Writes go one after another, so the file keeps the order things happened in.
  if (logFile) writing = writing.then(() => new Promise(done => {
    fs.stat(logFile, (error, stat) => {
      if (!error && stat.size > 5 * 1024 * 1024) { try { fs.renameSync(logFile, logFile.replace(/\.jsonl$/, '.previous.jsonl')); } catch {} }
      fs.appendFile(logFile, JSON.stringify(item) + '\n', () => done());
    });
  }));
}
function report() {
  return {
    policy: Object.entries(POLICY).map(([key, v]) => ({ key, ...v })),
    counters: { ...counters },
    recent: recent.slice(-200).reverse(),
    logFile
  };
}

// Renderer pages may only load local files; any web request from the UI is blocked and logged.
function guardRenderer(session) {
  session.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url;
    if (/^(file|devtools|data|blob|chrome-extension|chrome):/i.test(url)) return callback({});
    record({ purpose: 'renderer', destination: url.split('?')[0].slice(0, 200), allowed: false, reason: 'Interface may not contact the network' });
    callback({ cancel: true });
  });
}
// Chromium switches that stop background services from contacting the internet. disable-features is set once only
// (Chromium keeps just the last value): CalculateNativeWinOcclusion is also off, so a window covered by another one
// keeps drawing and a site test you started still gets its pictures.
function hardenChromium(app) {
  for (const sw of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability', 'no-pings', 'disable-breakpad', 'disable-client-side-phishing-detection', 'disable-sync']) app.commandLine.appendSwitch(sw);
  app.commandLine.appendSwitch('disable-features', 'AutofillServerCommunication,OptimizationHints,MediaRouter,DialMediaRouteProvider,SpellcheckService,CalculateNativeWinOcclusion');
}

module.exports = { init, ipKind, capability, assertCapability, check, checkCommand, guardedFetch, isCloudModel, assertLocalModel, hostKind, report, guardRenderer, hardenChromium, PrivacyError, record };
