// A small IMAP server for tests (3.1): enough of IMAP4rev1 (with UIDPLUS, MOVE and SPECIAL-USE) for the app's mail
// client, with mailboxes held in memory. Never used by the app itself; tests start it on 127.0.0.1.
//   const { start, message } = require('./imap-test-server.cjs');
//   const srv = await start({ user: 'me@example.test', pass: 'x', mailboxes: { INBOX: [message({...})], Trash: [] } });
//   srv.port, srv.state (the mailboxes, to check what changed), srv.log (commands seen), await srv.close()
// Unknown commands are answered BAD and listed in srv.unknown, so a test can see what is missing.
const net = require('node:net');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SPECIAL = { Trash: '\\Trash', Archive: '\\Archive', Junk: '\\Junk', Sent: '\\Sent', Drafts: '\\Drafts' };

// ---------- messages ----------
// A raw RFC 5322 message from simple fields.
function message({ from = 'Sender <sender@example.test>', to = 'me@example.test', cc = '', subject = 'Hello', date = new Date(), text = 'Hello.', headers = {}, messageId, flags = [], sizePad = 0 } = {}) {
  const d = date instanceof Date ? date : new Date(date);
  const lines = [`From: ${from}`, `To: ${to}`, ...(cc ? [`Cc: ${cc}`] : []), `Subject: ${subject}`, `Date: ${d.toUTCString().replace('GMT', '+0000')}`, `Message-ID: ${messageId || `<${Math.random().toString(36).slice(2)}@example.test>`}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit', ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
  const body = text + (sizePad ? `\r\n${'x'.repeat(76)}\r\n`.repeat(Math.ceil(sizePad / 78)) : '');
  return { raw: Buffer.from(`${lines.join('\r\n')}\r\n\r\n${body.replace(/\r?\n/g, '\r\n')}\r\n`, 'utf8'), internalDate: d, flags };
}
function headerOf(raw) { const s = raw.toString('utf8'); const i = s.indexOf('\r\n\r\n'); return i < 0 ? s : s.slice(0, i + 2); }
function bodyOf(raw) { const s = raw.toString('utf8'); const i = s.indexOf('\r\n\r\n'); return i < 0 ? '' : s.slice(i + 4); }
function headerFields(raw) {
  const out = [];
  for (const line of headerOf(raw).replace(/\r\n[ \t]+/g, ' ').split('\r\n')) { const m = line.match(/^([^:\s]+):\s*(.*)$/); if (m) out.push([m[1], m[2]]); }
  return out;
}
const field = (raw, name) => headerFields(raw).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] || '';
function addresses(value) {
  if (!value) return null;
  const parts = value.match(/("[^"]*"|[^,])+/g) || [];
  return parts.map(p => {
    const m = p.trim().match(/^(?:"?([^"<]*?)"?\s*)?<([^>]+)>$/) || [null, '', p.trim()];
    const [mailbox, host] = String(m[2]).split('@');
    return [m[1] ? m[1].trim() : null, null, mailbox || null, host || null];
  });
}

// ---------- writing responses ----------
function q(v) {
  if (v === null || v === undefined || v === '') return 'NIL';
  const s = String(v);
  if (/[\r\n]/.test(s) || /[^\x20-\x7e]/.test(s) || s.length > 300) return `{${Buffer.byteLength(s)}}\r\n${s}`;
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
const list = (items) => items === null ? 'NIL' : `(${items.join(' ')})`;
function envelope(raw) {
  const addr = (name) => { const a = addresses(field(raw, name)); return a ? `(${a.map(x => `(${x.map(q).join(' ')})`).join('')})` : 'NIL'; };
  const from = addr('From');
  return `(${q(field(raw, 'Date'))} ${q(field(raw, 'Subject'))} ${from} ${field(raw, 'Sender') ? addr('Sender') : from} ${field(raw, 'Reply-To') ? addr('Reply-To') : from} ${addr('To')} ${addr('Cc')} ${addr('Bcc')} ${q(field(raw, 'In-Reply-To'))} ${q(field(raw, 'Message-ID'))})`;
}
function internalDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `"${p(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000"`;
}
const literal = (buf) => `{${buf.length}}\r\n${buf.toString('utf8')}`;

// ---------- reading commands ----------
// Tokens: atoms (with [...] kept whole, as in BODY.PEEK[HEADER.FIELDS (A B)]), quoted strings, literals and lists.
function tokenize(s) {
  let i = 0;
  const parse = () => {
    const out = [];
    while (i < s.length) {
      const c = s[i];
      if (c === ' ') { i++; continue; }
      if (c === ')') { i++; return out; }
      if (c === '(') { i++; out.push(parse()); continue; }
      if (c === '"') { let v = ''; i++; while (i < s.length && s[i] !== '"') { if (s[i] === '\\') i++; v += s[i++]; } i++; out.push({ str: v }); continue; }
      if (c === '\u0000') { const end = s.indexOf('\u0001', i); out.push({ str: s.slice(i + 1, end) }); i = end + 1; continue; }   // a literal
      let v = '';
      while (i < s.length && s[i] !== ' ' && s[i] !== ')' && s[i] !== '(') {
        if (s[i] === '[') { const end = s.indexOf(']', i); v += s.slice(i, end + 1); i = end + 1; continue; }
        v += s[i++];
      }
      out.push(v);
    }
    return out;
  };
  return parse();
}
const text = (t) => typeof t === 'object' && t && 'str' in t ? t.str : String(t);
function seqSet(spec, max) {
  const out = new Set();
  for (const part of String(spec).split(',')) {
    const [a, b] = part.split(':').map(x => x === '*' ? max : Number(x));
    if (b === undefined) out.add(a); else for (let n = Math.min(a, b); n <= Math.max(a, b); n++) out.add(n);
  }
  return out;
}
function searchDate(s) { const m = String(s).match(/^(\d{1,2})-(\w{3})-(\d{4})$/); return m ? Date.UTC(Number(m[3]), MONTHS.indexOf(m[2]), Number(m[1])) : NaN; }

// ---------- the server ----------
function start({ user = 'me@example.test', pass = 'test-pass', mailboxes = { INBOX: [], Trash: [], Archive: [], Sent: [], Drafts: [] }, port = 0, rejectTopLevel = false } = {}) {
  const state = {};
  let uidValidity = 1000;
  const make = (path) => { state[path] = { uidValidity: uidValidity++, uidNext: 1, messages: [] }; return state[path]; };
  const add = (path, m) => { const box = state[path] || make(path); box.messages.push({ uid: box.uidNext++, flags: new Set(m.flags || []), internalDate: m.internalDate || new Date(), raw: m.raw }); };
  for (const [path, msgs] of Object.entries(mailboxes)) { make(path); for (const m of msgs) add(path, m); }
  const log = [], unknown = [];
  const sockets = new Set();

  const server = net.createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket));
    let buffer = Buffer.alloc(0), authed = false, selected = null, readOnly = false, idling = null, pending = null;
    const send = (line) => { if (!socket.destroyed) socket.write(line + '\r\n'); };
    const caps = 'IMAP4rev1 UIDPLUS MOVE SPECIAL-USE LITERAL+ IDLE';
    send(`* OK [CAPABILITY ${caps}] Test IMAP ready`);
    const box = () => state[selected];
    const exists = () => send(`* ${box().messages.length} EXISTS`);

    function matches(m, seq, crit, k) {
      // Returns [ok, next index]
      const t = crit[k];
      if (Array.isArray(t)) { let j = 0, ok = true; while (j < t.length) { const [o, n] = matches(m, seq, t, j); ok = ok && o; j = n; } return [ok, k + 1]; }
      const key = String(text(t)).toUpperCase();
      const arg = () => text(crit[k + 1]);
      const hdr = (name) => field(m.raw, name).toLowerCase();
      switch (key) {
        case 'ALL': return [true, k + 1];
        case 'SEEN': return [m.flags.has('\\Seen'), k + 1];
        case 'UNSEEN': return [!m.flags.has('\\Seen'), k + 1];
        case 'FLAGGED': return [m.flags.has('\\Flagged'), k + 1];
        case 'UNFLAGGED': return [!m.flags.has('\\Flagged'), k + 1];
        case 'ANSWERED': return [m.flags.has('\\Answered'), k + 1];
        case 'UNANSWERED': return [!m.flags.has('\\Answered'), k + 1];
        case 'DELETED': return [m.flags.has('\\Deleted'), k + 1];
        case 'UNDELETED': return [!m.flags.has('\\Deleted'), k + 1];
        case 'FROM': case 'TO': case 'CC': case 'SUBJECT': return [hdr(key === 'SUBJECT' ? 'Subject' : key[0] + key.slice(1).toLowerCase()).includes(arg().toLowerCase()), k + 2];
        case 'BODY': return [bodyOf(m.raw).toLowerCase().includes(arg().toLowerCase()), k + 2];
        case 'TEXT': return [m.raw.toString('utf8').toLowerCase().includes(arg().toLowerCase()), k + 2];
        case 'HEADER': { const v = field(m.raw, text(crit[k + 1])); const want = text(crit[k + 2]); return [want ? v.toLowerCase().includes(want.toLowerCase()) : !!v, k + 3]; }
        case 'BEFORE': return [m.internalDate.getTime() < searchDate(arg()), k + 2];
        case 'SINCE': return [m.internalDate.getTime() >= searchDate(arg()), k + 2];
        case 'ON': { const d = searchDate(arg()); return [m.internalDate.getTime() >= d && m.internalDate.getTime() < d + 86400000, k + 2]; }
        case 'SENTBEFORE': return [Date.parse(field(m.raw, 'Date')) < searchDate(arg()), k + 2];
        case 'SENTSINCE': return [Date.parse(field(m.raw, 'Date')) >= searchDate(arg()), k + 2];
        case 'LARGER': return [m.raw.length > Number(arg()), k + 2];
        case 'SMALLER': return [m.raw.length < Number(arg()), k + 2];
        case 'UID': return [seqSet(arg(), Math.max(0, ...box().messages.map(x => x.uid))).has(m.uid), k + 2];
        case 'NOT': { const [o, n] = matches(m, seq, crit, k + 1); return [!o, n]; }
        case 'OR': { const [a, n1] = matches(m, seq, crit, k + 1); const [b, n2] = matches(m, seq, crit, n1); return [a || b, n2]; }
        default:
          if (/^[\d*:,]+$/.test(key)) return [seqSet(key, box().messages.length).has(seq), k + 1];
          unknown.push(`SEARCH ${key}`); return [false, k + 1];
      }
    }
    function search(crit, uidMode) {
      const out = [];
      box().messages.forEach((m, i) => { let ok = true, k = 0; while (k < crit.length) { const [o, n] = matches(m, i + 1, crit, k); ok = ok && o; k = n; } if (ok) out.push(uidMode ? m.uid : i + 1); });
      return out;
    }
    function targets(spec, uidMode) {
      const msgs = box().messages;
      if (uidMode) { const set = seqSet(spec, Math.max(0, ...msgs.map(m => m.uid))); return msgs.map((m, i) => [m, i + 1]).filter(([m]) => set.has(m.uid)); }
      const set = seqSet(spec, msgs.length); return msgs.map((m, i) => [m, i + 1]).filter(([, s]) => set.has(s));
    }
    function fetchItems(items) {
      let list = Array.isArray(items) ? items.map(text) : [text(items)];
      const macro = { ALL: ['FLAGS', 'INTERNALDATE', 'RFC822.SIZE', 'ENVELOPE'], FAST: ['FLAGS', 'INTERNALDATE', 'RFC822.SIZE'], FULL: ['FLAGS', 'INTERNALDATE', 'RFC822.SIZE', 'ENVELOPE', 'BODYSTRUCTURE'] };
      if (list.length === 1 && macro[list[0].toUpperCase()]) list = macro[list[0].toUpperCase()];
      return list;
    }
    function fetchOne(m, seq, items, uidMode) {
      const parts = [];
      if (uidMode && !items.some(x => x.toUpperCase() === 'UID')) parts.push(`UID ${m.uid}`);
      let markSeen = false;
      for (const raw of items) {
        const it = raw.toUpperCase();
        if (it === 'UID') parts.push(`UID ${m.uid}`);
        else if (it === 'FLAGS') parts.push(`FLAGS (${[...m.flags].join(' ')})`);
        else if (it === 'INTERNALDATE') parts.push(`INTERNALDATE ${internalDate(m.internalDate)}`);
        else if (it === 'RFC822.SIZE') parts.push(`RFC822.SIZE ${m.raw.length}`);
        else if (it === 'ENVELOPE') parts.push(`ENVELOPE ${envelope(m.raw)}`);
        else if (it === 'BODYSTRUCTURE' || it === 'BODY') parts.push(`${it} ("TEXT" "PLAIN" ("CHARSET" "utf-8") NIL NIL "8BIT" ${Buffer.byteLength(bodyOf(m.raw))} ${bodyOf(m.raw).split('\r\n').length})`);
        else if (it === 'MODSEQ') parts.push('MODSEQ (1)');
        else if (/^(BODY(\.PEEK)?\[|RFC822(\.HEADER|\.TEXT)?$)/.test(it)) {
          const section = (raw.match(/\[(.*)\]/) || [])[1] || '';
          const partial = raw.match(/<(\d+)(?:\.(\d+))?>$/);
          let buf;
          if (it === 'RFC822.HEADER' || /^HEADER$/i.test(section)) buf = Buffer.from(headerOf(m.raw) + '\r\n');
          else if (it === 'RFC822.TEXT' || /^TEXT$/i.test(section)) buf = Buffer.from(bodyOf(m.raw));
          else if (/^HEADER\.FIELDS(\.NOT)?/i.test(section)) {
            const names = (section.match(/\(([^)]*)\)/) || [])[1].split(/\s+/).filter(Boolean).map(x => x.toLowerCase());
            const not = /\.NOT/i.test(section);
            const keep = headerOf(m.raw).replace(/\r\n(?=[ \t])/g, '\u0002').split('\r\n').filter(l => l && (names.includes(l.split(':')[0].toLowerCase()) !== not)).map(l => l.replace(/\u0002/g, '\r\n'));
            buf = Buffer.from(keep.join('\r\n') + (keep.length ? '\r\n' : '') + '\r\n');
          } else buf = m.raw;
          if (partial) buf = buf.subarray(Number(partial[1]), partial[2] ? Number(partial[1]) + Number(partial[2]) : undefined);
          const name = it.startsWith('RFC822') ? raw.toUpperCase() : `BODY[${section}]${partial ? `<${partial[1]}>` : ''}`;
          parts.push(`${name} ${literal(buf)}`);
          if (!/PEEK/.test(it) && it !== 'RFC822.HEADER' && !readOnly) markSeen = true;
        } else unknown.push(`FETCH ${it}`);
      }
      if (markSeen && !m.flags.has('\\Seen')) { m.flags.add('\\Seen'); parts.push(`FLAGS (${[...m.flags].join(' ')})`); }
      send(`* ${seq} FETCH (${parts.join(' ')})`);
    }
    function expunge(predicate, uidMode) {
      const b = box();
      for (let i = b.messages.length - 1; i >= 0; i--) if (predicate(b.messages[i])) { b.messages.splice(i, 1); send(`* ${i + 1} EXPUNGE`); }
    }
    function listBoxes(pattern) {
      const re = new RegExp(`^${String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/%/g, '[^/]*')}$`, 'i');
      for (const path of Object.keys(state).filter(p => re.test(p))) {
        const flags = ['\\HasNoChildren', ...(SPECIAL[path] ? [SPECIAL[path]] : [])];
        send(`* LIST (${flags.join(' ')}) "/" ${q(path)}`);
      }
    }

    function handle(line) {
      log.push(line.replace(/\u0000[\s\S]*?\u0001/g, '{literal}').slice(0, 200));
      if (idling) { if (/^DONE$/i.test(line.trim())) { send(`${idling} OK IDLE done`); idling = null; } return; }
      const sp = line.indexOf(' ');
      const tag = line.slice(0, sp), rest = line.slice(sp + 1);
      const args = tokenize(rest);
      let cmd = String(args.shift() || '').toUpperCase();
      let uidMode = false;
      if (cmd === 'UID') { uidMode = true; cmd = String(args.shift() || '').toUpperCase(); }
      const ok = (msg = 'done') => send(`${tag} OK ${msg}`);
      const no = (msg) => send(`${tag} NO ${msg}`);
      try {
        switch (cmd) {
          case 'CAPABILITY': send(`* CAPABILITY ${caps}`); return ok();
          case 'NOOP': case 'CHECK': return ok();
          case 'LOGOUT': send('* BYE logging out'); ok(); socket.end(); return;
          case 'LOGIN': if (text(args[0]) === user && text(args[1]) === pass) { authed = true; return ok(`[CAPABILITY ${caps}] logged in`); } return no('[AUTHENTICATIONFAILED] Invalid credentials');
          case 'ID': send('* ID NIL'); return ok();
          case 'ENABLE': return ok();
          case 'NAMESPACE': send('* NAMESPACE (("" "/")) NIL NIL'); return ok();
          case 'IDLE': idling = tag; send('+ idling'); return;
        }
        if (!authed) return send(`${tag} BAD log in first`);
        switch (cmd) {
          case 'LIST': case 'LSUB': case 'XLIST': {
            const a = Array.isArray(args[0]) ? args.slice(1) : args;   // LIST (SPECIAL-USE) "" "*"
            if (text(a[1] ?? '*') === '') send('* LIST (\\Noselect) "/" ""');   // asks for the hierarchy delimiter
            else listBoxes(text(a[1] ?? '*'));
            return ok();
          }
          case 'STATUS': {
            const path = text(args[0]); const b = state[path]; if (!b) return no('no such mailbox');
            const want = (args[1] || []).map(x => String(x).toUpperCase());
            const vals = { MESSAGES: b.messages.length, UNSEEN: b.messages.filter(m => !m.flags.has('\\Seen')).length, UIDNEXT: b.uidNext, UIDVALIDITY: b.uidValidity, RECENT: 0 };
            send(`* STATUS ${q(path)} (${want.filter(w => w in vals).map(w => `${w} ${vals[w]}`).join(' ')})`);
            return ok();
          }
          case 'SELECT': case 'EXAMINE': {
            const path = text(args[0]); const b = state[path] || Object.entries(state).find(([p]) => p.toLowerCase() === path.toLowerCase())?.[1];
            if (!b) return no('[NONEXISTENT] no such mailbox');
            selected = Object.keys(state).find(p => state[p] === b); readOnly = cmd === 'EXAMINE';
            send('* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)');
            send('* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] flags');
            exists(); send('* 0 RECENT');
            send(`* OK [UIDVALIDITY ${b.uidValidity}] uids valid`); send(`* OK [UIDNEXT ${b.uidNext}] next uid`);
            return ok(`[${readOnly ? 'READ-ONLY' : 'READ-WRITE'}] selected`);
          }
          // rejectTopLevel: like servers that keep every folder under INBOX (3.11 tests).
          case 'CREATE': { const path = text(args[0]); if (state[path]) return no('[ALREADYEXISTS] mailbox exists'); if (rejectTopLevel && !/^INBOX\//i.test(path)) return no('[CANNOT] folders must be under INBOX'); make(path); return ok(); }
          case 'DELETE': { const path = text(args[0]); delete state[path]; return ok(); }
          case 'SUBSCRIBE': case 'UNSUBSCRIBE': return ok();
          case 'CLOSE': case 'UNSELECT': if (cmd === 'CLOSE' && selected && !readOnly) expunge(m => m.flags.has('\\Deleted')); selected = null; return ok();
          case 'APPEND': {
            const path = text(args[0]); const b = state[path]; if (!b) return no('[TRYCREATE] no such mailbox');
            const flags = Array.isArray(args[1]) ? args[1].map(text) : [];
            add(path, { raw: Buffer.from(text(args[args.length - 1]), 'utf8'), flags, internalDate: new Date() });
            return ok(`[APPENDUID ${b.uidValidity} ${b.uidNext - 1}] appended`);
          }
        }
        if (!selected) return send(`${tag} BAD select a mailbox first`);
        switch (cmd) {
          case 'SEARCH': { const crit = args[0] && String(text(args[0])).toUpperCase() === 'CHARSET' ? args.slice(2) : args; send(`* SEARCH${search(crit, uidMode).map(n => ' ' + n).join('')}`); return ok(); }
          case 'FETCH': { const items = fetchItems(args[1]); for (const [m, seq] of targets(text(args[0]), uidMode)) fetchOne(m, seq, items, uidMode); return ok(); }
          case 'STORE': {
            if (readOnly) return no('read-only');
            const how = String(text(args[1])).toUpperCase(), flags = (Array.isArray(args[2]) ? args[2] : [args[2]]).map(text);
            for (const [m, seq] of targets(text(args[0]), uidMode)) {
              if (how.startsWith('+')) flags.forEach(f => m.flags.add(f)); else if (how.startsWith('-')) flags.forEach(f => m.flags.delete(f)); else m.flags = new Set(flags);
              if (!how.includes('SILENT')) send(`* ${seq} FETCH (UID ${m.uid} FLAGS (${[...m.flags].join(' ')}))`);
            }
            return ok();
          }
          case 'COPY': case 'MOVE': {
            if (cmd === 'MOVE' && readOnly) return no('read-only');
            const dest = state[text(args[1])]; if (!dest) return no('[TRYCREATE] no such mailbox');
            const list = targets(text(args[0]), uidMode); const from = [], to = [];
            for (const [m] of list) { from.push(m.uid); to.push(dest.uidNext); dest.messages.push({ uid: dest.uidNext++, flags: new Set(m.flags), internalDate: m.internalDate, raw: m.raw }); }
            if (list.length) send(`* OK [COPYUID ${dest.uidValidity} ${from.join(',')} ${to.join(',')}] copied`);
            if (cmd === 'MOVE') { const gone = new Set(list.map(([m]) => m)); expunge(m => gone.has(m)); }
            return ok();
          }
          case 'EXPUNGE': {
            if (readOnly) return no('read-only');
            const set = uidMode ? seqSet(text(args[0]), Math.max(0, ...box().messages.map(m => m.uid))) : null;
            expunge(m => m.flags.has('\\Deleted') && (!set || set.has(m.uid)));
            return ok();
          }
        }
        unknown.push(line.slice(0, 120));
        send(`${tag} BAD unknown command ${cmd}`);
      } catch (e) { send(`${tag} BAD ${String(e.message).replace(/\r?\n/g, ' ')}`); }
    }

    // A command line may carry literals ({n} then n bytes); they are folded into the line between \u0000 and \u0001.
    let acc = '';
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (pending) {
          if (buffer.length < pending) return;
          acc += `\u0000${buffer.subarray(0, pending).toString('utf8')}\u0001`;
          buffer = buffer.subarray(pending); pending = null;
          continue;
        }
        const end = buffer.indexOf('\r\n'); if (end < 0) return;
        const line = acc + buffer.subarray(0, end).toString('utf8'); buffer = buffer.subarray(end + 2); acc = '';
        const m = line.match(/\{(\d+)(\+)?\}$/);
        if (m) { acc = line.slice(0, -m[0].length); pending = Number(m[1]); if (!m[2]) send('+ go ahead'); continue; }
        handle(line);
      }
    });
    socket.on('error', () => {});
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({
    port: server.address().port, state, log, unknown, add,
    close: () => new Promise(r => { for (const s of sockets) s.destroy(); server.close(() => r()); })
  })));
}

module.exports = { start, message };

// Run on its own: node tests/imap-test-server.cjs [port] — a seeded mailbox for trying the Email page by hand.
if (require.main === module) {
  const now = Date.now(), day = 86400000;
  start({ port: Number(process.argv[2]) || 1143, mailboxes: {
    INBOX: [message({ from: 'Ann Smith <ann@example.test>', subject: 'Lunch on Friday?', text: 'Are you free for lunch on Friday?', date: new Date(now - 3600000) }), message({ from: 'News <news@shop.example.test>', subject: 'This week only', headers: { 'List-Unsubscribe': '<mailto:unsub@shop.example.test>' }, date: new Date(now - day) })],
    Trash: [], Archive: [], Sent: [], Drafts: []
  } }).then(s => console.log(`Test IMAP server on 127.0.0.1:${s.port} (user me@example.test, password test-pass)`));
}
