// Finding apps to open by name, the way the Start menu shows them ("Opera GX Browser", "Calculator", "Excel").
// The list comes from Windows itself (Get-StartApps, which includes Store apps), with the Start-menu shortcut
// folders as a fallback. Apps are launched through Windows' own app launcher. Nothing is downloaded or installed.
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');

const SHORTCUT = /\.(lnk|url|appref-ms)$/i;
const SKIP = /uninstall|readme|help|website|release notes|license/i;
let cache = { at: 0, list: [] };

// Windows' own list of Start-menu apps: [{ name, appId }].
function windowsStartApps() {
  return new Promise(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress'],
      { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        if (error) return resolve([]);
        try { const list = JSON.parse(stdout || '[]'); resolve((Array.isArray(list) ? list : [list]).filter(a => a?.Name && a.AppID && !SKIP.test(a.Name)).map(a => ({ name: a.Name, appId: a.AppID }))); }
        catch { resolve([]); }
      });
  });
}
async function walk(folder, depth, out) {
  if (depth > 4) return;
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const full = path.join(folder, e.name);
    if (e.isDirectory()) await walk(full, depth + 1, out);
    else if (SHORTCUT.test(e.name) && !SKIP.test(e.name)) out.push({ name: e.name.replace(SHORTCUT, ''), path: full });
  }
}
async function startMenuApps() {
  if (Date.now() - cache.at < 120000 && cache.list.length) return cache.list;
  let list = await windowsStartApps();
  if (!list.length) {
    for (const folder of [process.env.ProgramData && path.join(process.env.ProgramData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      process.env.APPDATA && path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs')].filter(Boolean)) await walk(folder, 0, list);
  }
  cache = { at: Date.now(), list };
  return list;
}
const words = (s) => String(s).toLowerCase().replace(/\.exe$/, '').split(/[^a-z0-9+]+/).filter(Boolean);

// The best match for what was asked: exact name first, then a name that starts with it, then one that contains
// every word asked for. A full path to a program is used as it is. Returns null when nothing fits.
async function findApp(query, apps) {
  const asked = String(query || '').trim();
  if (!asked) return null;
  if (path.isAbsolute(asked)) {
    const ok = await fs.stat(asked).then(s => s.isFile()).catch(() => false);
    return ok && /\.(exe|lnk|url|appref-ms)$/i.test(asked) ? { name: path.basename(asked).replace(/\.(exe|lnk|url|appref-ms)$/i, ''), path: asked } : null;
  }
  const list = apps || await startMenuApps();
  const want = words(asked);
  if (!want.length) return null;
  const q = want.join(' ');
  const scored = list.map(app => {
    const have = words(app.name), name = have.join(' ');
    let score = 0;
    if (name === q) score = 100;
    else if (name.startsWith(q + ' ')) score = 80 - (have.length - want.length);
    else if (want.every(w => have.some(h => h.startsWith(w)))) score = 60 - (have.length - want.length);
    return { app, score };
  }).filter(s => s.score > 0).sort((a, b) => b.score - a.score || a.app.name.length - b.app.name.length);
  return scored[0]?.app || null;
}
// Does this message ask to open an app? Only then is "open an app" offered to the model (offering it on every
// message made small models suggest opening things all the time). Yes when a verb such as open / launch / start is
// followed by the name of an app in the Start menu ("launch Opera GX"), or by the word app / program / browser.
// "Start the analysis" or "run the numbers" are not app requests.
const VERB = /\b(open|launch|start|run|fire up|load up|bring up)\s+(?:up\s+)?(?:the\s+|my\s+|a\s+)?([^.,;!?\n]{1,60})/i;
async function appRequested(text, apps) {
  const m = VERB.exec(String(text || ''));
  if (!m) return null;
  const phrase = m[2].trim().replace(/\b(please|for me|now|app|application|program)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const generic = /\b(app|application|program|browser)\b/i.test(m[2]);
  const list = apps || await startMenuApps();
  const parts = phrase.split(' ');
  for (let n = Math.min(parts.length, 5); n > 0; n--) {
    const found = await findApp(parts.slice(0, n).join(' '), list);
    if (found) return { name: found.name, asked: parts.slice(0, n).join(' ') };
  }
  if (generic) return { name: '', asked: phrase };
  // "Open Excel" with no such app: a capitalised name is most likely an app that is not installed.
  return /^[A-Z]/.test(m[2].trim()) ? { name: '', asked: parts.slice(0, 3).join(' '), notFound: true } : null;
}
// How to start it: a Start-menu app through Windows' app launcher, a shortcut or program file directly.
function launchCommand(app) {
  if (app.appId) return { file: 'explorer.exe', args: [`shell:AppsFolder\\${app.appId}`] };
  if (/\.exe$/i.test(app.path)) return { file: app.path, args: [] };
  return { open: app.path };
}

module.exports = { findApp, startMenuApps, launchCommand, appRequested };
