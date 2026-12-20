// Privacy Guard: the one place that decides whether the app may open a network connection,
// which models may run, and which capabilities are switched on. Features call check()/fetch()
// here instead of deciding for themselves, and every decision is written to a local audit log.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const dns = require('node:dns').promises;

const MODES = {
  strict: { label: 'Strict offline', detail: 'Only Ollama on this computer. No network connections at all.' },
  lan: { label: 'Local network', detail: 'This computer and your local network (an Ollama server or database in the office). Nothing on the internet.' },
  connectors: { label: 'Connectors allowed', detail: 'As Local network, plus the external databases and APIs you configured yourself. AI still runs locally.' }
};
// Capabilities that would act outside the app. Each starts switched off and can be turned on in Settings → Actions;
// switched on they are 'ask'. Anything that leaves the app (an email, an opened link, an API change, a screen action,
// a plan step) then needs the user's approval every single time; reading (email, a web page) is logged instead.
// Two things stay locked whatever the switches say: operating websites (logging in, clicking) and moving money.
const POLICY = {
  'ai.local': { state: 'allowed', label: 'Local AI processing (Ollama on this computer or LAN)' },
  'ai.cloud': { state: 'disabled-by-policy', label: 'Cloud AI models (Ollama “-cloud” models through your own Ollama sign-in; when switched on, every use is logged and Auto still prefers local models)' },
  'screen.capture': { state: 'allowed', label: 'Screen capture for local analysis (asks every time)' },
  'screen.actions': { state: 'disabled-by-policy', label: 'Clicking, typing or opening apps on screen (asks before every action when switched on)' },
  'api.read': { state: 'allowed', label: 'Reading from APIs you configured (GET, needs “Connectors allowed” for internet hosts)' },
  'api.write': { state: 'disabled-by-policy', label: 'Changing data through APIs you configured (POST/PUT/PATCH/DELETE; asks before every request when switched on)' },
  'web.read': { state: 'disabled-by-policy', label: 'Reading public web pages (text only; every page logged; needs “Connectors allowed” for the internet)' },
  'web.open': { state: 'disabled-by-policy', label: 'Opening links in your browser (asks every time when switched on)' },
  'browser.use': { state: 'disabled-by-policy', label: 'The assistant using the built-in browser: opening pages, reading them, scrolling, clicking and typing (a click that sends, submits, posts or confirms asks every time; never passwords or payment details)' },
  'web.automation': { state: 'blocked', label: 'Typing passwords, codes, card or bank details on websites, and paying there (never: you do these yourself)' },
  'whatsapp.send': { state: 'disabled-by-policy', label: 'Sending WhatsApp messages through WhatsApp Web in the built-in browser (each one waits in Actions for your approval)' },
  'whatsapp.read': { state: 'disabled-by-policy', label: 'Reading your WhatsApp chat list in WhatsApp Web in the built-in browser (names, the last message and unread counts; chats are not opened, so nothing is marked read)' },
  'messages.send': { state: 'disabled-by-policy', label: 'Sending email through your own mail server (asks before every email when switched on)' },
  'email.read': { state: 'disabled-by-policy', label: 'Reading your email (IMAP, read-only; only the folders and senders you allow)' },
  'audit.osv': { state: 'disabled-by-policy', label: 'Checking the dependencies of your repositories against the public vulnerability database osv.dev (sends package names and versions only; every lookup logged)' },
  'github.push': { state: 'disabled-by-policy', label: 'Pushing work branches to GitHub and opening pull requests (asks before every push, showing the diff; never the default branch, never forced, never merged)' },
  'email.manage': { state: 'disabled-by-policy', label: 'Sorting and tidying your email: marking, moving, archiving, moving to Trash (asks before every change when switched on; never deletes for good)' },
  'payments.prepare': { state: 'disabled-by-policy', label: 'Preparing payments for you to complete yourself (the app never moves money)' },
  'transactions': { state: 'blocked', label: 'Making payments or moving money itself (never)' },
  'folder.commands': { state: 'ask', label: 'Running commands in a project folder (asks every time)' },
  'models.download': { state: 'ask', label: 'Downloading models (only when you press Download)' },
  'images.cloud': { state: 'ask', label: 'Sending photos to a hosted tagging service you added (Connectors allowed only; every upload logged)' },
  'files.organise': { state: 'disabled-by-policy', label: 'Sorting and moving photos into folders (asks before every plan when switched on)' }
};

let mode = 'lan';
let logFile = null;
let save = async () => {};
const recent = [];
const counters = { allowed: 0, blocked: 0 };
let writing = Promise.resolve();

function init(options) {
  mode = MODES[options.mode] ? options.mode : 'lan';
  save = options.save || save;
  logFile = path.join(options.dataDir, 'privacy-log.jsonl');
}
function getMode() { return mode; }
async function setMode(next) {
  if (!MODES[next]) throw new Error('Unknown privacy mode.');
  mode = next;
  record({ purpose: 'settings', destination: 'privacy mode', allowed: true, reason: `Mode set to ${MODES[next].label}` });
  await save(mode);
  return report();
}
function capability(name) { return POLICY[name]?.state || 'blocked'; }
// Only the interaction functions can be switched, and only between off and "asks every time".
const SWITCHABLE = ['api.write', 'screen.actions', 'files.organise', 'messages.send', 'whatsapp.send', 'whatsapp.read', 'email.read', 'email.manage', 'github.push', 'audit.osv', 'web.read', 'web.open', 'browser.use', 'payments.prepare', 'ai.cloud'];
function setCapability(name, on) {
  if (!SWITCHABLE.includes(name)) throw new PrivacyError(`${POLICY[name]?.label || name} cannot be switched on.`);
  const next = on ? 'ask' : 'disabled-by-policy';
  if (POLICY[name].state === next) return;
  POLICY[name].state = next;
  record({ purpose: 'settings', destination: name, allowed: true, reason: `${POLICY[name].label}: ${on ? 'switched on' : 'switched off'}` });
}
function assertCapability(name) {
  const state = capability(name);
  if (state === 'blocked' || state === 'disabled-by-policy') {
    record({ purpose: 'capability', destination: name, allowed: false, reason: `${POLICY[name]?.label || name} is ${state}` });
    throw new PrivacyError(SWITCHABLE.includes(name) ? `${POLICY[name].label.replace(/ \(.*\)$/, '')} is switched off. Turn it on in Settings → Actions.` : `${POLICY[name]?.label || name} is switched off in this version (Privacy Guard).`);
  }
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
  } catch {}
  hostCache.set(name, kind);
  return kind;
}

// ---------- decisions ----------
// purpose: ollama | connector | docs-import | browser | setup | model-download | github
async function check(target, purpose) {
  let host = target, label = target;
  try { const u = new URL(target); host = u.hostname; label = u.origin; } catch {}
  const kind = await hostKind(host);
  let allowed = false, reason = '';
  if (purpose === 'ollama') {
    allowed = kind === 'loopback' || (kind === 'private' && mode !== 'strict');
    reason = allowed ? `Ollama on ${kind === 'loopback' ? 'this computer' : 'the local network'}` : kind === 'public' ? 'Ollama must run on this computer or your local network; internet hosts are never used for AI.' : 'Strict offline mode allows only Ollama on this computer.';
  } else if (purpose === 'connector' || purpose === 'docs-import') {
    allowed = kind === 'loopback' || (kind === 'private' && mode !== 'strict') || (kind === 'public' && mode === 'connectors');
    reason = allowed ? `User-configured ${purpose === 'connector' ? 'data source' : 'documentation'} (${kind})` : mode === 'strict' ? 'Strict offline mode blocks all network data sources.' : `${label} is on the internet. Switch Privacy to “Connectors allowed” to use external data sources.`;
  } else if (purpose === 'image-cloud') {
    // A hosted tagging service the user added: on the internet only in "Connectors allowed"; a local one (LM Studio) always.
    allowed = kind === 'loopback' || (kind === 'private' && mode !== 'strict') || (kind === 'public' && mode === 'connectors');
    reason = allowed ? 'Photo sent for tagging to a service you added' : mode === 'strict' ? 'Strict offline mode blocks hosted photo tagging.' : 'Hosted photo tagging is on the internet. Switch Privacy to “Connectors allowed” to use it.';
  } else if (purpose === 'email' || purpose === 'web') {
    // Your own mail server, or a web page you asked for: on this computer or the local network unless Strict; on the
    // internet only in "Connectors allowed".
    allowed = kind === 'loopback' || (kind === 'private' && mode !== 'strict') || (kind === 'public' && mode === 'connectors');
    reason = allowed ? (purpose === 'email' ? 'Your mail server' : 'Web page you asked for') : mode === 'strict' ? 'Strict offline mode blocks all network access.' : `${label} is on the internet. Switch Privacy to “Connectors allowed” to use it.`;
  } else if (purpose === 'osv') {
    // 3.6: the public vulnerability database, for dependency checks in audits; only package names and versions.
    allowed = kind === 'loopback' || (host === 'api.osv.dev' && mode !== 'strict' && capability('audit.osv') === 'ask');
    reason = allowed ? 'Package names and versions checked against osv.dev (nothing else sent)' : mode === 'strict' ? 'Strict offline mode blocks the vulnerability lookup.' : capability('audit.osv') !== 'ask' ? 'Checking dependencies is switched off (Settings → Actions).' : 'Only api.osv.dev may be used for dependency checks.';
  } else if (purpose === 'github') {
    // 3.5: only github.com and api.github.com, for the GitHub function the user connected; never in Strict.
    const gh = ['github.com', 'api.github.com'].includes(host);
    allowed = kind === 'loopback' || (gh && mode !== 'strict');
    reason = allowed ? 'GitHub, for the repositories you connected' : mode === 'strict' ? 'Strict offline mode blocks GitHub.' : 'The GitHub function may only reach github.com and api.github.com.';
  } else if (purpose === 'browser' || purpose === 'setup' || purpose === 'model-download') {
    allowed = mode !== 'strict';
    reason = allowed ? 'Opened at your request (no chat data sent)' : 'Strict offline mode blocks internet access.';
  } else reason = 'Unknown purpose';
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
  // A cloud model runs only when the user switched cloud models on and Privacy is "Connectors allowed"; every use is logged.
  if (isCloudModel(model) && capability('ai.cloud') === 'ask' && mode === 'connectors') {
    record({ purpose: 'model', destination: typeof model === 'string' ? model : model.name, allowed: true, reason: 'Cloud model used: you switched cloud models on' });
    return;
  }
  if (isCloudModel(model)) {
    record({ purpose: 'model', destination: typeof model === 'string' ? model : model.name, allowed: false, reason: 'Cloud model refused' });
    throw new PrivacyError(`“${typeof model === 'string' ? model : model.name}” is a cloud model that would send your conversation off this computer. ${capability('ai.cloud') === 'ask' ? 'Cloud models are switched on, but Privacy must be “Connectors allowed”.' : 'Switch “Cloud AI models” on in Settings → Actions (and Privacy to “Connectors allowed”) to use it, or choose a local model.'}`);
  }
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
// Returns { network, reasons, hosts, verdict } — verdict is 'allow', 'warn' or 'block' for the current mode.
async function checkCommand(command) {
  const text = String(command || '');
  const reasons = [...new Set(NETWORK_COMMANDS.filter(([re]) => re.test(text)).map(([re, why]) => `${(text.match(re)?.[0] || '').trim().split(/\s+/).slice(0, 2).join(' ')} ${why}`))];
  if (!reasons.length) return { network: false, reasons, hosts: [], verdict: 'allow' };
  const hosts = [...new Set([...text.matchAll(/https?:\/\/([^/\s'"`:]+)/gi)].map(m => m[1]).concat([...text.matchAll(/\\\\([\w.-]+)\\/g)].map(m => m[1])))];
  const kinds = await Promise.all(hosts.map(hostKind));
  const onlyLocal = hosts.length > 0 && kinds.every(k => k !== 'public') && reasons.every(r => / uses a network address$| downloads from the internet$| connects to another computer$| tests a network connection$/.test(r));
  const verdict = mode === 'strict' ? (onlyLocal && kinds.every(k => k === 'loopback') ? 'warn' : 'block') : mode === 'lan' ? (onlyLocal ? 'warn' : 'block') : 'warn';
  return { network: true, reasons, hosts, verdict };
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
    mode, modes: MODES,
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

module.exports = { init, ipKind, getMode, setMode, MODES, capability, setCapability, SWITCHABLE, assertCapability, check, checkCommand, guardedFetch, isCloudModel, assertLocalModel, hostKind, report, guardRenderer, hardenChromium, PrivacyError, record };
