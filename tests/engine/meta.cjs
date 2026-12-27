// Instagram and Facebook through Meta's API (5.0), against the stand-in (tests/meta-test-server.cjs): never Meta,
// never a real account. Connecting (the token checked, kept encrypted, a wrong one refused), reading (only changed
// conversations cost requests; a message is read once by the model), the store, Follow up rows, the 24-hour window,
// sending after approval, renewing the Instagram token, Meta's errors in plain words, and the privacy rule.
// Usage: node tests/engine/meta.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const meta = require('../../electron/meta.cjs');
const privacy = require('../../electron/privacy.cjs');
const follow = require('../../electron/follow-up.cjs');
const { start, IG_TOKEN, PAGE_TOKEN, IG_ID, PAGE_ID } = require('../meta-test-server.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };
const fails = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } };

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-meta-'));
  let clock = Date.parse('2026-12-10T10:00:00Z');
  const api = await start(0, { now: () => clock });
  const log = [], cards = [], read = [];
  const answers = {
    '@mia.model': { needsReply: true, priority: 3, summary: 'Mia asks if you can shoot on the 14th; she needs to know by tomorrow.', replies: ['Yes, the 14th works.', 'Sorry, I am booked on the 14th.'], items: [], model: 'stand-in' },
    '@old.client': { needsReply: true, priority: 1, summary: 'An old client asks for the price list.', replies: ['I will send it today.'], items: [], model: 'stand-in' },
    'Jan Test': { needsReply: true, priority: 1, summary: 'Jan asks whether you do family shoots on Sundays.', replies: ['Yes, we do.'], items: [], model: 'stand-in' }
  };
  const setup = () => meta.init({ dataDir, now: () => clock, pause: async () => {}, isBusy: () => false,
    privacy: { check: async (url, purpose) => { log.push({ check: new URL(url).host, purpose }); }, record: (e) => log.push(e) },
    encrypt: (s) => 'enc:' + Buffer.from(String(s)).toString('base64'), decrypt: (s) => String(s || '').startsWith('enc:') ? Buffer.from(s.slice(4), 'base64').toString() : '',
    readCard: async (c, label) => { read.push(`${label}:${c.name}`); if (!answers[c.name]) throw new Error('the model did not return a usable card'); return answers[c.name]; },
    onCard: (c, f) => cards.push([c.who, f.priority]) });
  setup();
  check('the stand-in address is taken only on a test profile', (() => { meta.setTest({ api: api.url }); return meta.status().test; })());

  // ---------- connecting ----------
  check('nothing connected: reading says so', /Nothing is connected yet/.test(await fails(() => meta.readNow())));
  check('something that is not a token is refused before any request', /does not look like an access token/.test(await fails(() => meta.connect({ channel: 'instagram', token: 'hello there' }))) && api.calls.length === 0);
  check('a token Meta does not accept is refused, in plain words, and nothing is kept', /no longer accepts the access token/.test(await fails(() => meta.connect({ channel: 'instagram', token: 'X'.repeat(40) }))) && meta.status().accounts.length === 0);
  const ig = await meta.connect({ channel: 'instagram', token: `  ${IG_TOKEN}\n` });
  check('Instagram connects: the account is named, with 60 days on the token', ig.name === '@studio.example' && ig.channel === 'instagram' && ig.daysLeft === 60 && ig.accountType === 'business', JSON.stringify(ig));
  const page = await meta.connect({ channel: 'facebook', token: PAGE_TOKEN, pageId: PAGE_ID });
  check('the Facebook Page connects after its conversations could be listed', page.name === 'Example Studio' && meta.status().accounts.length === 2 && api.calls.some(c => c.path.endsWith(`/${PAGE_ID}/conversations`)));
  const onDisk = fs.readFileSync(path.join(dataDir, 'meta.json'), 'utf8');
  check('the token is on disk only encrypted, and never in an address', !onDisk.includes(IG_TOKEN) && !onDisk.includes(PAGE_TOKEN) && /"tokenEnc": "enc:/.test(onDisk) && api.calls.every(c => !c.hasTokenInUrl) && !JSON.stringify(meta.status()).includes(IG_TOKEN));
  check('connecting is in the privacy log, and every request was checked as "meta"', log.some(e => /Connected Instagram as @studio.example/.test(e.reason || '')) && log.filter(e => e.check).every(e => e.purpose === 'meta'));
  check('connecting the same account again replaces it', (await meta.connect({ channel: 'instagram', token: IG_TOKEN })) && meta.status().accounts.length === 2);

  // ---------- reading ----------
  api.calls.length = 0;
  let r = await meta.readNow(); await meta.drain(5000);
  check('a read looks at each conversation: four with a newest message from the other person or from you', r.accounts === 2 && r.conversations === 4 && r.looked === 4 && r.fresh === 3 && !r.errors.length, JSON.stringify(r));
  check('the requests are the documented ones (conversations, the conversation\'s messages, the newest message)', api.calls.some(c => c.path === '/v27.0/me/conversations' && c.query.platform === 'instagram') && api.calls.some(c => c.path === `/v27.0/${PAGE_ID}/conversations` && c.query.platform === 'messenger') && api.calls.some(c => c.path === '/v27.0/ig_c1' && c.query.fields === 'messages') && api.calls.some(c => c.path === '/v27.0/ig_m1' && c.query.fields === 'id,created_time,from,to,message'));
  check('only the newest message of a conversation is fetched', !api.calls.some(c => c.path === '/v27.0/ig_m3'));
  check('each new message is read once by the model, with its channel named', read.sort().join() === 'Facebook:Jan Test,Instagram:@mia.model,Instagram:@old.client', read.join());
  let b = meta.brief();
  check('what needs you: urgent first, with who, the summary, replies and the account', b.needs.length === 3 && b.needs[0].who === '@mia.model' && b.needs[0].priority === 3 && b.needs[0].replies.length === 2 && b.needs[0].account === '@studio.example' && b.counts.urgent === 1, JSON.stringify(b.needs.map(x => [x.who, x.priority])));
  check('a conversation you answered last does not ask for you', !b.needs.some(x => x.who === '@ben.b') && meta.thread(`instagram:${IG_ID}:ig_c3`).state === 'replied');
  check('inside 24 hours a reply is possible; after it, not', b.needs.find(x => x.who === '@mia.model').canReply && b.needs.find(x => x.who === '@mia.model').hoursLeft === 22 && !b.needs.find(x => x.who === '@old.client').canReply);
  check('an urgent card reaches main (for the notification)', cards.some(([who, p]) => who === '@mia.model' && p === 3));
  api.calls.length = 0; read.length = 0;
  r = await meta.readNow(); await meta.drain(2000);
  check('a second read with nothing new costs one request per account and asks the model nothing', r.looked === 0 && api.calls.length === 2 && read.length === 0, `${api.calls.length} calls`);
  check('the read is in the privacy log with what was read, not the messages', log.some(e => /Read Instagram \(@studio.example\): 3 conversation\(s\)/.test(e.reason || '')) && !JSON.stringify(log).includes('14th'));

  // ---------- Follow up ----------
  const rows = follow.compose({ social: meta.followRows(), now: clock }).rows;
  check('Follow up gets the rows: channel, who, the summary, how long, business account', rows.length === 3 && rows[0].id === `instagram:instagram:${IG_ID}:ig_c1` && rows[0].channelLabel === 'Instagram' && /14th/.test(rows[0].text) && rows[0].accountType === 'business' && rows.some(x => x.channel === 'facebook' && x.who === 'Jan Test'), JSON.stringify(rows.map(x => [x.id, x.waited])));

  // ---------- replying ----------
  const miaKey = `instagram:${IG_ID}:ig_c1`, oldKey = `instagram:${IG_ID}:ig_c2`, janKey = `facebook:${PAGE_ID}:t_fb1`;
  check('a reply is checked before it waits in Actions: empty, too long, unknown conversation', /empty/.test(await fails(() => meta.replyTarget(miaKey, '  '))) && /at most 1,000/.test(await fails(() => meta.replyTarget(miaKey, 'é'.repeat(501)))) && /not in the list/.test(await fails(() => meta.replyTarget('nope', 'Hi'))));
  const target = meta.replyTarget(miaKey, ' Yes, the 14th works. ');
  check('what Actions keeps: the conversation, the channel, the name and your words', target.thread === miaKey && target.channel === 'instagram' && target.name === '@mia.model' && target.text === 'Yes, the 14th works.');
  meta.setState(miaKey, 'queued');
  check('queued: listed as waiting for your approval, not as answered', meta.brief().queued.some(x => x.key === miaKey) && !meta.brief().needs.some(x => x.key === miaKey));
  api.calls.length = 0;
  const late = await fails(() => meta.send(oldKey, 'Here is the price list.'));
  check('after 24 hours a reply is refused here, with no request to Meta', /within 24 hours/.test(late) && /Instagram app/.test(late) && api.calls.length === 0 && api.sent.length === 0, late);
  const sent = await meta.send(miaKey, 'Yes, the 14th works.');
  check('approved: sent once to that person, as Meta documents it', /Sent on Instagram to @mia.model/.test(sent.note) && api.sent.length === 1 && api.sent[0].to === '9001' && api.sent[0].text === 'Yes, the 14th works.' && api.calls.at(-1).path === '/v27.0/me/messages' && api.calls.at(-1).body.recipient.id === '9001' && !('messaging_type' in api.calls.at(-1).body), JSON.stringify(api.calls.at(-1)));
  check('sent: the conversation is answered', meta.thread(miaKey).state === 'replied' && !meta.brief().queued.length);
  await meta.send(janKey, 'Yes, we do.');
  check('a Page reply goes to the Page\'s messages with messaging_type RESPONSE', api.sent[1].side === 'facebook' && api.calls.at(-1).path === `/v27.0/${PAGE_ID}/messages` && api.calls.at(-1).body.messaging_type === 'RESPONSE' && api.calls.at(-1).body.recipient.id === '7001');
  r = await meta.readNow(); await meta.drain(2000);
  check('the next read sees your own message last and keeps the conversation answered', meta.thread(miaKey).state === 'replied' && r.fresh === 0, JSON.stringify(r));
  // A new message from Mia, an hour later: it asks for you again.
  clock += 3600e3;
  api.data.instagram.conversations[0].messages.push({ id: 'ig_m9', created_time: new Date(clock).toISOString(), from: { username: 'mia.model', id: '9001' }, to: { data: [{ username: 'studio.example', id: IG_ID }] }, message: 'Great, what time?' });
  api.data.instagram.conversations[0].updated_time = new Date(clock).toISOString();
  answers['@mia.model'] = { needsReply: true, priority: 1, summary: 'Mia asks what time.', replies: [], items: [], model: 'stand-in' };
  await meta.readNow(); await meta.drain(2000);
  check('a new message from them opens the conversation again', meta.thread(miaKey).state === 'open' && /what time/.test(meta.thread(miaKey).summary));
  meta.setState(miaKey, 'done');
  check('Done: it stops asking for you', !meta.brief().needs.some(x => x.key === miaKey));

  // ---------- Meta's errors, in plain words ----------
  const say = (code, sub, ch = 'instagram') => meta.explain({ code, error_subcode: sub, message: 'raw text from Meta' }, ch).message;
  check('expired token, outside the window, app without Advanced Access, message access off, too many requests', /no longer accepts the access token/.test(say(190, 463)) && /within 24 hours/.test(say(10, 2018278)) && /Advanced Access/.test(say(200, 2018028, 'facebook')) && /Allow access to messages/.test(say(200, 2534041)) && /too many requests/.test(say(613, 2534040)) && /does not have the permission/.test(say(200, 0)));
  api.ctx.fail = { code: 190, sub: 463, message: 'Error validating access token: Session has expired', once: false };
  r = await meta.readNow();
  check('a read with an expired token says so per account and keeps what was read', r.errors.length === 2 && r.errors.some(x => /^Instagram: Instagram no longer accepts/.test(x)) && meta.status().accounts.every(a => a.lastError) && meta.brief().needs.length >= 1, r.errors.join(' | '));
  api.ctx.fail = null;

  // ---------- renewing the Instagram token ----------
  clock += 8 * 86400000;
  r = await meta.readNow();
  check('after a week the Instagram token is renewed by itself: 60 more days, still encrypted', api.ctx.refreshed === 1 && meta.status().accounts.find(a => a.channel === 'instagram').daysLeft === 60 && !fs.readFileSync(path.join(dataDir, 'meta.json'), 'utf8').includes(`${IG_TOKEN}R`) && log.some(e => /Renewed the Instagram access token/.test(e.reason || '')) && !r.errors.length, JSON.stringify(r));
  r = await meta.readNow();
  check('…and not again straight away', api.ctx.refreshed === 1);

  // ---------- settings, the store after a restart, disconnecting ----------
  check('check every 15, 30 or 60 minutes, or only when asked', meta.status().every === 30 && meta.setSettings({ every: 0 }).every === 0 && /15, 30 or 60/.test(await fails(() => meta.setSettings({ every: 7 }))));
  setup(); meta.setTest({ api: api.url });
  check('after a restart the accounts and what was read are still there', meta.status().accounts.length === 2 && meta.status().every === 0 && !!meta.thread(janKey));
  meta.disconnect(`facebook:${PAGE_ID}`);
  check('disconnecting removes the token and what was read from that account', meta.status().accounts.length === 1 && !meta.thread(janKey) && !fs.readFileSync(path.join(dataDir, 'meta.json'), 'utf8').includes(PAGE_ID) && log.some(e => /Disconnected Facebook/.test(e.reason || '')));

  // ---------- the privacy rule ----------
  privacy.init?.({ dataDir });
  check('the privacy guard lets "meta" reach only Meta\'s two API hosts', (await privacy.check('https://graph.instagram.com/x', 'meta')).allowed && (await privacy.check('https://graph.facebook.com/x', 'meta')).allowed && /only reach graph\.instagram\.com/.test(await fails(() => privacy.check('https://example.com/x', 'meta'))));

  meta.close(); await api.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
