// 4.0 (PLAN-4 phase 2): what each desk puts in the Ask index, as rows of { key, title, text, date, link }.
// Each reader takes what it needs as arguments, so it can be tested without the app. Rows describe things in words
// (folder, people, tags, sender, path); the files themselves are never copied into the index.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const day = (s) => String(s || '').slice(0, 10);
const join = (list) => list.filter(Boolean).join('. ');

// Photos: one row per unique photo (RAW+JPEG and exact copies collapse to the keeper) with what is known about it.
function photoRows(lib, photos) {
  const db = photos.catalog(lib.path).db;
  const safe = (q) => { try { return db.prepare(q).all(); } catch { return []; } };
  const who = new Map();
  for (const x of safe('SELECT sha1, person FROM people')) { if (!who.has(x.sha1)) who.set(x.sha1, []); who.get(x.sha1).push(x.person); }
  const shoot = new Map(safe('SELECT rel, shoot FROM shoots').map(x => [x.rel, x.shoot]));
  const rate = new Map(safe('SELECT sha1, stars, label FROM ratings').map(x => [x.sha1, x]));
  return photos.search(lib.path, {}).map(r => {
    const t = r.tag || {}, g = rate.get(r.sha1), people = who.get(r.sha1) || [];
    const text = join([
      `Library ${lib.name}`, `Folder ${r.folder || '(top)'}`, shoot.get(r.rel) && `Shoot ${shoot.get(r.rel)}`,
      people.length && `People: ${[...new Set(people)].join(', ')}`, r.kind && `Kind ${r.kind}`, r.genre && `Genre ${r.genre}`,
      t.description, t.altText && t.altText !== t.description ? t.altText : '', (t.keywords || []).length && `Tags: ${t.keywords.join(', ')}`,
      (t.mood || []).length && `Mood: ${t.mood.join(', ')}`, t.memeText && `Text in it: ${t.memeText}`,
      r.camera && `Camera ${r.camera}${r.lens ? `, ${r.lens}` : ''}`, r.taken && `Taken ${day(r.taken)}`,
      g?.stars ? `${g.stars} stars` : '', g?.label === 'Green' ? 'Pick' : g?.label === 'Red' ? 'Reject' : '', r.raw ? 'RAW' : ''
    ]);
    return { key: `photo:${lib.id}:${r.sha1 || r.rel}`, title: r.name || path.basename(r.rel), text, date: day(r.taken || r.mtime), link: { type: 'photo', library: lib.id, rel: r.rel } };
  });
}

// Mail: the newest headers in each folder the assistant may read (the account's own rules decide which), never bodies.
// 4.1: with what the mail brain found (its one-line summary, to-dos, payments and dates), joined only to messages the
// assistant may list anyway, so the account's folder and sender rules still decide what Ask can see.
async function mailRows(email, { perFolder = 50, folders = 3, triage = [], brain = [] } = {}) {
  const out = [];
  const cards = new Map(brain.map(c => [`${c.accountId}:${c.folder}:${c.uid}`, c]));
  // 4.0: what Triage found: which messages need your reply, and mail you sent that is waiting on someone.
  const status = new Map();
  for (const t of triage) {
    for (const m of t.reply || []) status.set(`${t.account}:${m.folder}:${m.uid}`, `Needs your reply (${m.why}). Not replied yet`);
    for (const m of t.fyi || []) status.set(`${t.account}:${m.folder}:${m.uid}`, `FYI: ${m.why}`);
    for (const s of [...(t.due || []), ...(t.waiting || [])]) out.push({ key: `mail:${t.account}:sent:${s.messageId}`, title: s.subject || '(no subject)', text: join([`You sent this to ${(s.to || []).join(', ')}`, `No answer yet after ${s.days} day${s.days === 1 ? '' : 's'}`, (t.due || []).includes(s) ? 'Follow-up due. Waiting on them' : 'Waiting on them', `Account ${t.address}`]), date: day(s.date), link: { type: 'page', page: 'email' } });
  }
  for (const a of email.list().accounts) {
    const allowed = (a.rules?.readFolders?.length ? a.rules.readFolders : ['INBOX']).slice(0, folders);
    for (const folder of allowed) {
      let r; try { r = await email.inbox({ account: a.id, folder, limit: perFolder, by: 'assistant' }); } catch { continue; }
      for (const m of r.messages || []) out.push({ key: `mail:${a.id}:${folder}:${m.uid}`, title: m.subject || '(no subject)', text: join([`From ${m.fromName ? `${m.fromName} <${m.from}>` : m.from}`, `Account ${a.address}`, `Folder ${folder}`, m.unread ? 'Unread' : '', m.flagged ? 'Flagged' : '', status.get(`${a.id}:${folder}:${m.uid}`), cards.get(`${a.id}:${folder}:${m.uid}`)?.summary, cards.get(`${a.id}:${folder}:${m.uid}`)?.items]), date: day(m.date), link: { type: 'mail', account: a.id, folder, uid: m.uid } });
    }
  }
  return out;
}

// PC: the live description (one row per line: processor, memory, card, drives, warnings) and the installed apps.
function pcRows(description, apps = [], view = null) {
  const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const rows = String(description || '').split('\n').filter(Boolean).map((line, i) => {
    const [head] = line.split(':');
    return { key: `pc:line:${head.trim().toLowerCase()}:${i}`, title: head.trim().slice(0, 60) || 'Reading', text: line, date: now.slice(0, 10), link: { type: 'page', page: 'system' } };
  });
  // 4.0: the PC report (errors and crashes, startup, changes since last week, disk health).
  const s = view?.snap;
  if (s) {
    const d = s.at.slice(0, 10), link = { type: 'page', page: 'system' };
    rows.push({ key: 'pc:report', title: 'PC report', text: view.text, date: d, link });
    for (const e of s.events.filter(e => e.kind === 'crash')) rows.push({ key: `pc:crash:${e.key}`, title: `Crash: ${e.app || e.source}`, text: `${e.app || e.source} crashed ${e.count} time${e.count === 1 ? '' : 's'} in the last 7 days, last on ${e.last.slice(0, 10)}. ${e.text}`, date: e.last.slice(0, 10), link });
    for (const e of view.errors || []) rows.push({ key: `pc:error:${e.source}`, title: `Error: ${e.source}`, text: `Windows error from ${e.source}, ${e.count} time${e.count === 1 ? '' : 's'} in the last 7 days. ${e.text}`, date: e.last.slice(0, 10), link });
    rows.push({ key: 'pc:startup', title: 'Startup apps', text: `Starts with Windows: ${s.startup.map(x => x.name).join(', ')}`, date: d, link });
    for (const k of s.disks) rows.push({ key: `pc:disk:${k.name}`, title: `Disk ${k.name}`, text: `Disk ${k.name} (${k.media}, ${k.gb} GB) health ${k.health}`, date: d, link });
    if (view.diff) rows.push({ key: 'pc:changes', title: 'Changes since last week', text: view.text.split('\n').filter(l => /^Changes since|^- (Installed|Removed|Updated|New|No longer|.*free space)/.test(l)).join('\n'), date: d, link });
  }
  for (const a of apps) rows.push({ key: `pc:app:${a.name}`, title: a.name, text: `Installed app ${a.name}`, date: '', link: { type: 'page', page: 'system' } });
  return rows;
}

// Code: files in your folders and repository copies (path, and the first lines of code and text files).
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.venv', 'venv', '__pycache__', '.photos', 'bin', 'obj', '.next', 'target', 'coverage', '.idea', '.vs', 'outputs']);
const CODE_EXT = new Set(['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.cs', '.java', '.go', '.rs', '.php', '.rb', '.c', '.h', '.cpp', '.hpp', '.sql', '.ps1', '.sh', '.html', '.css', '.scss', '.vue', '.svelte', '.json', '.yml', '.yaml', '.toml', '.md', '.txt', '.xml', '.ini', '.cfg', '.kt', '.swift', '.dart', '.lua', '.bat']);
async function codeRows(roots, { perRoot = 3000, total = 15000, head = 1200, maxBytes = 256 * 1024 } = {}) {
  const out = [];
  for (const root of roots) {
    let n = 0;
    const walk = async (dir, depth) => {
      if (depth > 8 || n >= perRoot || out.length >= total) return;
      let entries; try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (n >= perRoot || out.length >= total) return;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) await walk(full, depth + 1); continue; }
        const ext = path.extname(e.name).toLowerCase();
        if (!e.isFile() || !CODE_EXT.has(ext)) continue;
        let first = '', mtime = '';
        try { const st = await fsp.stat(full); mtime = st.mtime.toISOString(); if (st.size <= maxBytes) { const fd = await fsp.open(full, 'r'); try { const b = Buffer.alloc(head); const { bytesRead } = await fd.read(b, 0, head, 0); first = b.subarray(0, bytesRead).toString('utf8'); } finally { await fd.close(); } } } catch { continue; }
        if (first.includes('\u0000')) first = '';
        const rel = path.relative(root.path, full).split(path.sep).join('/');
        out.push({ key: `code:${root.id}:${rel}`, title: `${root.name}/${rel}`, text: `${rel.replace(/[/_.-]+/g, ' ')}\n${first}`, date: day(mtime), link: { type: 'file', root: root.id, rel, path: full } });
        n++;
      }
    };
    if (fs.existsSync(root.path)) await walk(root.path, 0);
  }
  return out;
}

// Business: each data source, its tables (with columns) or API endpoints. Servers are described from what is saved;
// nothing is queried to build the index.
async function businessRows(sources, schemaOf) {
  const out = [];
  for (const s of sources) {
    if (['photos', 'images', 'note', 'doc'].includes(s.type)) continue;
    out.push({ key: `biz:${s.id}`, title: s.name, text: join([s.typeLabel || s.type, s.key && `@${s.key}`, s.host && `Server ${s.host}`, s.database && `Database ${s.database}`, (s.endpoints || []).length && `Endpoints: ${s.endpoints.map(e => e.name || e.path).join(', ')}`]), date: s.created ? new Date(s.created).toISOString().slice(0, 10) : '', link: { type: 'source', id: s.id } });
    if (['file', 'folder', 'sqlite'].includes(s.type) && schemaOf) {
      try {
        const sc = await Promise.race([schemaOf(s.id), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 8000))]);
        for (const t of sc.tables || []) out.push({ key: `biz:${s.id}:${t.name}`, title: `${s.name} · ${t.name}`, text: join([`Table ${t.name} in ${s.name}`, t.rows != null && `${t.rows} rows`, (t.columns || []).length && `Columns: ${t.columns.map(c => c.name || c).join(', ')}`]), date: '', link: { type: 'source', id: s.id, table: t.name } });
      } catch {}
    }
  }
  return out;
}

// Chats: each earlier conversation's title and summary (the app writes these about 10 minutes after a chat goes quiet).
function chatRows(layers) {
  return layers.map(r => ({ key: r.key, title: r.title || 'Chat', text: join([r.l0, r.l1]), date: r.at ? day(/^\d+$/.test(String(r.at)) ? new Date(Number(r.at)).toISOString() : r.at) : '', link: { type: 'chat', id: String(r.key).replace(/^chat:/, '') } }));
}

module.exports = { photoRows, mailRows, pcRows, codeRows, businessRows, chatRows, CODE_EXT, SKIP_DIRS };
