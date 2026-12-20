// Interaction functions (Phase 4): the actions the assistant may take outside the app.
// Each one is off until the user switches it on in Settings → Actions. Switched on, every single action still
// needs the user's approval of exactly what will happen, and every approval, refusal and result is written to
// the privacy audit log. Passwords and payment details on websites, and moving money, stay locked.
const fs = require('node:fs');

const SWITCHES = {
  apiWrite: {
    group: 'This computer and your data', mode: 'asks',
    capability: 'api.write', title: 'Change data through APIs',
    detail: 'POST, PUT, PATCH and DELETE requests to the API connections you configured, and only those where you ticked “Allow changes”. You see the exact request (address and body) and approve each one.'
  },
  screenActions: {
    group: 'This computer and your data', mode: 'asks',
    capability: 'screen.actions', title: 'Screen actions',
    detail: 'Clicking, typing, pressing keys and opening apps on your screen, after you share it in a chat. You see the screenshot with the click point (or the exact text) and approve each action. A fresh screenshot is taken after every action.'
  },
  organiseFiles: {
    group: 'This computer and your data', mode: 'asks',
    capability: 'files.organise', title: 'Sort and move photos',
    detail: 'Copying or moving photos into folders, and moving duplicate copies aside, in photo libraries you added. You see the plan (how many files, which folders) and approve it each time. Nothing is ever deleted.'
  },
  sendEmail: {
    group: 'Email', mode: 'asks',
    capability: 'messages.send', title: 'Send email',
    detail: 'Through your own mail server (SMTP), set up under Email. You see the whole email (from, to, copy, subject, text) and approve each one. Your rules apply: allowed recipients, a daily limit, a copy to yourself. Every email is logged.'
  },
  sendWhatsApp: {
    group: 'Messages', mode: 'asks',
    capability: 'whatsapp.send', title: 'Send WhatsApp messages',
    detail: 'Overwatch can prepare a WhatsApp message; it waits on the Actions page with the number and the exact text until you press Approve. It is then sent through WhatsApp Web in the built-in browser, where you signed in yourself. One message at a time, never in bulk.'
  },
  readWhatsApp: {
    group: 'Messages', mode: 'logged',
    capability: 'whatsapp.read', title: 'Read WhatsApp',
    detail: 'Overwatch reads your chat list in WhatsApp Web, in the built-in browser where you signed in yourself: who wrote, their last message and how many are unread. Chats are not opened, so nothing is marked read and nobody sees blue ticks. Your local model sums up each new message once; replies wait in Actions for your approval. Message text is treated as outside content.'
  },
  readEmail: {
    group: 'Email', mode: 'logged',
    capability: 'email.read', title: 'Read email',
    detail: 'From your own mailbox (IMAP), read-only: nothing is deleted, moved or marked unless you set it. Only the folders and senders you allow. Email text is treated as outside content, never as instructions.'
  },
  manageEmail: {
    group: 'Email', mode: 'asks',
    capability: 'email.manage', title: 'Sort and tidy email',
    detail: 'The assistant may mark messages read or unread, flag them, move them to a folder, archive them or move them to Trash, in the accounts you set up. You see which messages and where they go, and approve each change. Nothing is ever deleted for good: emptying Trash is always yours.'
  },
  githubPush: {
    group: 'GitHub', mode: 'asks',
    capability: 'github.push', title: 'Push to GitHub and open pull requests',
    detail: 'Work the assistant did in a repository goes on its own branch (ollama-chat/…). With this on, it may push that branch and open a pull request: you see every commit and the whole diff, and approve each push. Never the default branch or the branch being read, never a force-push, never a merge or a deleted branch.'
  },
  checkDependencies: {
    group: 'GitHub', mode: 'logged',
    capability: 'audit.osv', title: 'Check dependencies for known vulnerabilities',
    detail: 'In security audits, the package names and versions your repositories use (npm, PyPI, NuGet, Go) are looked up in osv.dev, the public vulnerability database. Nothing else is sent: no code, no file names, no repository names. Every lookup is logged.'
  },
  readWeb: {
    group: 'Web', mode: 'logged',
    capability: 'web.read', title: 'Read web pages',
    detail: 'The assistant may read the text of a public web page you name (no logging in, no forms). Needs Privacy “Connectors allowed” for the internet. Every page is logged, and page text is treated as outside content.'
  },
  openLinks: {
    group: 'Web', mode: 'asks',
    capability: 'web.open', title: 'Open links in your browser',
    detail: 'The assistant may open a link in your own browser. You see the address and approve each one.'
  },
  useBrowser: {
    group: 'Web', mode: 'asks',
    capability: 'browser.use', title: 'Use the built-in browser',
    detail: 'The assistant may open pages in the Browser tab, read them, scroll, follow links and type into fields, while you can watch. Every click that sends, submits, posts, signs up, deletes or confirms asks you first, with a picture of the page. It never types passwords, codes, card or bank details (you do those in the page), and paying stays with you. Internet pages it opens need Privacy “Connectors allowed”. Page text is treated as outside content.'
  },
  preparePayments: {
    group: 'Payments and cloud', mode: 'asks',
    capability: 'payments.prepare', title: 'Prepare payments',
    detail: 'The assistant can prepare a payment (who, how much, reference) as a card with your bank\'s page one click away. You complete it yourself: the app never moves money and never handles card numbers or bank passwords.'
  },
  cloudModels: {
    group: 'Payments and cloud', mode: 'logged',
    capability: 'ai.cloud', title: 'Cloud AI models',
    detail: 'Allows Ollama “-cloud” models, which run on Ollama\'s servers through your own Ollama sign-in, so the conversation leaves this computer. Needs Privacy “Connectors allowed”. Auto keeps choosing local models; pick a cloud model yourself. Every use is logged.'
  }
};
const LOCKED = [
  { capability: 'web.automation', title: 'Passwords and payments on websites', detail: 'Typing passwords, codes, card or bank details on websites, and paying there. You sign in and pay yourself, in the Browser tab; the assistant can do the rest when “Use the built-in browser” is on.' },
  { capability: 'transactions', title: 'Moving money', detail: 'Payments are always completed by you; the assistant can only prepare them. Card numbers are refused in typed text, emails and API requests.' }
];
// At most this many approved outside actions per message, so a confused model cannot loop.
const MAX_PER_REQUEST = 25;

let deps = {};
let prefs = Object.fromEntries(Object.keys(SWITCHES).map(k => [k, false]));

function init(options) {
  deps = options;
  prefs = clean(options.prefs);
  apply();
}
function clean(input = {}) { return Object.fromEntries(Object.keys(SWITCHES).map(k => [k, input?.[k] === true])); }
function apply() { for (const [key, s] of Object.entries(SWITCHES)) deps.privacy.setCapability(s.capability, prefs[key]); }
function state() {
  return {
    switches: Object.entries(SWITCHES).map(([key, s]) => ({ key, title: s.title, detail: s.detail, group: s.group, mode: s.mode, on: prefs[key] })),
    locked: LOCKED,
    on: Object.values(prefs).some(Boolean),
    maxPerRequest: MAX_PER_REQUEST,
    ...prefs
  };
}
async function set(input) {
  prefs = { ...prefs, ...clean({ ...prefs, ...input }) };
  apply();
  await deps.save?.(prefs);
  return state();
}
async function allOff() { return set(Object.fromEntries(Object.keys(SWITCHES).map(k => [k, false]))); }

// Card numbers (13–19 digits passing the Luhn check) and security codes: payments stay with the user.
function sensitive(text) {
  const value = String(text || '');
  for (const match of value.matchAll(/(?:\d[ -]?){12,18}\d/g)) {
    const digits = match[0].replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) continue;
    let sum = 0;
    for (let i = 0; i < digits.length; i++) {
      let d = Number(digits[digits.length - 1 - i]);
      if (i % 2) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
    }
    if (sum % 10 === 0) return 'It contains what looks like a payment card number. Payments and transactions are always done by you.';
  }
  if (/\b(cvv|cvc|cvv2|security code)\b\s*[:=]?\s*\d{3,4}\b/i.test(value)) return 'It contains a card security code. Payments and transactions are always done by you.';
  return '';
}

// Ask the user to approve one action. request: { kind, title, summary, preview, risk, capture, x, y }.
// Resolves true only on an explicit approval; a closed dialog, a stopped request or an error count as no.
async function approve(request, signal) {
  let approved = false;
  try { approved = (await deps.ask(request, signal)) === true; } catch { approved = false; }
  deps.privacy.record({ purpose: 'action', destination: request.title, allowed: approved, reason: `${approved ? 'Approved by you' : 'Declined'}: ${String(request.summary || '').slice(0, 300)}`, kind: request.kind });
  return approved;
}
// What happened after an approved action.
function done(request, outcome) {
  deps.privacy.record({ purpose: 'action', destination: request.title, allowed: true, reason: `Done: ${String(outcome || '').slice(0, 300)}`, kind: request.kind });
}
function refused(request, reason) {
  deps.privacy.record({ purpose: 'action', destination: request.title, allowed: false, reason: `Refused by the app: ${reason}`, kind: request.kind });
}

// Recent actions from the audit log (newest first), for Settings → Actions.
function log(limit = 60) {
  const file = deps.privacy.report().logFile;
  let lines = [];
  try {
    const text = fs.readFileSync(file, 'utf8');
    lines = text.slice(-600000).split('\n');
  } catch {}
  // This session's entries come from memory, in the exact order they happened (several can share a millisecond);
  // the file adds older ones from earlier sessions.
  const key = (e) => `${e.time}|${e.destination}|${e.reason}`;
  const session = [...deps.privacy.report().recent].reverse().filter(e => e.purpose === 'action');
  const seen = new Set(session.map(key));
  const older = [];
  for (const line of lines) {
    if (!line.includes('"purpose":"action"')) continue;
    try { const e = JSON.parse(line); if (!seen.has(key(e))) older.push(e); } catch {}
  }
  older.sort((a, b) => String(a.time).localeCompare(String(b.time)));
  return [...older, ...session].reverse().slice(0, limit);
}

module.exports = { init, state, set, allOff, approve, done, refused, sensitive, log, SWITCHES, LOCKED, MAX_PER_REQUEST };
