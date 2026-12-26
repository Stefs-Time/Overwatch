// A stand-in for Meta's Graph API (Instagram API with Instagram Login, and the Messenger Platform for a Page), for
// tests only. It answers the few requests electron/meta.cjs makes, in the shapes Meta documents (v27.0), from made-up
// conversations. Nothing here talks to Meta. Used by tests/engine/meta.cjs and tests/ui/social.mjs.
//
//   const { start } = require('./meta-test-server.cjs');
//   const meta = await start(11640);      // meta.url, meta.sent, meta.calls, meta.data, meta.close()
// Run by itself: node tests/meta-test-server.cjs [port]
const http = require('node:http');

// Made-up tokens (not the shape of real ones' secrets; just long enough to pass the format check).
const IG_TOKEN = 'IGTEST' + 'a1b2c3d4e5f6g7h8i9j0' + 'k1l2m3n4';
const PAGE_TOKEN = 'EAATEST' + 'z9y8x7w6v5u4t3s2r1q0' + 'p9o8n7m6';
const IG_ID = '17841400000000001', PAGE_ID = '100200300400500';

function fresh(nowMs = Date.now()) {
  const ago = (h) => new Date(nowMs - h * 3600e3).toISOString().replace('.000Z', '+0000');
  return {
    instagram: { me: { user_id: IG_ID, username: 'studio.example' }, conversations: [
      { id: 'ig_c1', updated_time: ago(2), messages: [{ id: 'ig_m1', created_time: ago(2), from: { username: 'mia.model', id: '9001' }, to: { data: [{ username: 'studio.example', id: IG_ID }] }, message: 'Hi! Are you free to shoot on the 14th? Need to know by tomorrow.' }] },
      { id: 'ig_c2', updated_time: ago(30), messages: [{ id: 'ig_m2', created_time: ago(30), from: { username: 'old.client', id: '9002' }, to: { data: [{ username: 'studio.example', id: IG_ID }] }, message: 'Could you send the price list?' }] },
      { id: 'ig_c3', updated_time: ago(5), messages: [
        { id: 'ig_m3', created_time: ago(6), from: { username: 'ben.b', id: '9003' }, to: { data: [{ username: 'studio.example', id: IG_ID }] }, message: 'Thanks for the photos!' },
        { id: 'ig_m4', created_time: ago(5), from: { username: 'studio.example', id: IG_ID }, to: { data: [{ username: 'ben.b', id: '9003' }] }, message: 'A pleasure, Ben.' }] }] },
    facebook: { me: { id: PAGE_ID, name: 'Example Studio' }, conversations: [
      { id: 't_fb1', updated_time: ago(1), messages: [{ id: 'm_fb1', created_time: ago(1), from: { name: 'Jan Test', email: 'jan@example.test', id: '7001' }, to: { data: [{ name: 'Example Studio', id: PAGE_ID }] }, message: 'Do you do family shoots on Sundays?' }] }] }
  };
}

function start(port = 0, { now = () => Date.now() } = {}) {
  const ctx = { data: fresh(now()), sent: [], calls: [], fail: null, refreshed: 0 };
  const err = (res, status, code, message, sub) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message, type: 'OAuthException', code, ...(sub ? { error_subcode: sub } : {}), fbtrace_id: 'TESTTRACE' } })); };
  const ok = (res, body) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    let body = ''; for await (const chunk of req) body += chunk;
    const json = body ? (() => { try { return JSON.parse(body); } catch { return null; } })() : null;
    ctx.calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), body: json, hasTokenInUrl: u.searchParams.has('access_token') });
    if (ctx.fail) { const f = ctx.fail; if (f.once) ctx.fail = null; return err(res, f.status || 400, f.code, f.message || 'Stand-in failure', f.sub); }
    const side = token === IG_TOKEN || token === `${IG_TOKEN}R` ? 'instagram' : token === PAGE_TOKEN ? 'facebook' : '';
    if (!side) return err(res, 400, 190, 'Invalid OAuth access token - Cannot parse access token', 467);
    const d = ctx.data[side];
    if (u.pathname === '/refresh_access_token' && side === 'instagram') { ctx.refreshed++; return ok(res, { access_token: `${IG_TOKEN}R`, token_type: 'bearer', expires_in: 5184000 }); }
    const m = u.pathname.match(/^\/v27\.0\/(.+)$/);
    if (!m) return err(res, 404, 100, 'Unknown path');
    const parts = m[1].split('/'), self = side === 'instagram' ? ['me', IG_ID] : ['me', PAGE_ID];
    if (parts.length === 1 && self.includes(parts[0]) && req.method === 'GET') return ok(res, d.me);
    if (parts.length === 2 && self.includes(parts[0]) && parts[1] === 'conversations') return ok(res, { data: d.conversations.map(c => ({ id: c.id, updated_time: c.updated_time })), paging: {} });
    if (parts.length === 2 && self.includes(parts[0]) && parts[1] === 'messages' && req.method === 'POST') {
      const to = json?.recipient?.id, text = json?.message?.text;
      const conv = d.conversations.find(c => c.messages.some(x => x.from.id === to));
      if (!conv || !text) return err(res, 400, 100, 'No matching user', 2534014);
      const last = [...conv.messages].filter(x => x.from.id === to).sort((a, b) => a.created_time < b.created_time ? 1 : -1)[0];
      if (now() - Date.parse(last.created_time.replace('+0000', 'Z')) > 24 * 3600e3) return err(res, 400, 10, 'This message is sent outside of allowed window.', 2018278);
      if (side === 'facebook' && json.messaging_type !== 'RESPONSE') return err(res, 400, 100, 'messaging_type is required');
      const id = `${side}_sent_${ctx.sent.length + 1}`, at = new Date(now()).toISOString().replace(/\.\d{3}Z$/, '+0000');
      conv.messages.push({ id, created_time: at, from: { id: self[1], ...(side === 'instagram' ? { username: d.me.username } : { name: d.me.name }) }, to: { data: [last.from] }, message: text });
      conv.updated_time = at;
      ctx.sent.push({ side, to, text });
      return ok(res, { recipient_id: to, message_id: id });
    }
    if (parts.length === 1 && req.method === 'GET') {
      const conv = d.conversations.find(c => c.id === parts[0]);
      if (conv) return ok(res, { messages: { data: conv.messages.map(x => ({ id: x.id, created_time: x.created_time })) }, id: conv.id });
      const msg = d.conversations.flatMap(c => c.messages).find(x => x.id === parts[0]);
      if (msg) return ok(res, msg);
    }
    return err(res, 404, 100, 'Unsupported get request.');
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve({ ...ctx, ctx, server, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => server.close(r)) })));
}
module.exports = { start, fresh, IG_TOKEN, PAGE_TOKEN, IG_ID, PAGE_ID };
if (require.main === module) start(Number(process.argv[2]) || 11640).then(s => console.log(`Stand-in Meta API on ${s.url}`));
