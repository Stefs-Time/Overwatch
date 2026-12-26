// Follow up (5.0): one list across mail, WhatsApp and Actions, made from the stores. Who waits on you, what waits for
// your approval, what you sent with no answer yet; the order; a reply in Actions hides the message it answers; a
// failed send comes to the top; counts per channel. No model and no network.
// Usage: node tests/engine/follow-up.cjs
const follow = require('../../electron/follow-up.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };

const now = '2026-12-10T10:00:00Z';
const mail = { ready: true, needs: [
  { key: 'a:INBOX:1', messageId: '<m1@example.test>', from: 'anna@example.test', fromName: 'Anna Client', subject: 'Quote for the wedding', summary: 'Anna asks for a quote by Friday.', date: '2026-12-08T09:00:00Z', priority: 2 },
  { key: 'a:INBOX:2', messageId: '<m2@example.test>', from: 'bank@example.test', fromName: '', subject: 'Card blocked', summary: 'Your card is blocked until you confirm.', date: '2026-12-10T07:00:00Z', priority: 3 },
  { key: 'a:INBOX:3', messageId: '<m3@example.test>', from: 'ben@example.test', fromName: 'Ben', subject: 'Lunch?', summary: '', date: '2026-12-09T12:00:00Z', priority: 1 }] };
const wa = { needs: [
  { name: 'Piet (plumber)', summary: 'Piet asks when he can come.', preview: 'When can I come?', seen: '2026-12-07T10:00:00Z', priority: 1 },
  { name: 'Family', summary: '', preview: 'Dad: can you call me please?', seen: '2026-12-10T08:00:00Z', priority: 1 }] };
const followUps = [{ messageId: '<s1@example.test>', to: ['carl@example.test'], subject: 'Invoice 104', date: '2026-12-01T10:00:00Z', days: 9 }];
const actions = [
  { id: 'q1', kind: 'email', status: 'waiting', to: ['ben@example.test'], subject: 'Re: Lunch?', text: 'Thursday works.', inReplyTo: '<m3@example.test>', created: '2026-12-10T09:00:00Z' },
  { id: 'q2', kind: 'whatsapp', status: 'waiting', to: ['Family'], chat: 'Family', text: 'Will call tonight.', created: '2026-12-10T09:30:00Z', error: 'WhatsApp is not signed in.' },
  { id: 'q3', kind: 'email', status: 'sent', to: ['x@example.test'], text: 'old', created: '2026-12-01T09:00:00Z' }];

const r = follow.compose({ mail, wa, followUps, actions, now });
const ids = r.rows.map(x => x.id);
check('one list across mail, WhatsApp, Actions and mail follow-ups', r.rows.length === 6 && r.counts.all === 6, ids.join(' '));
check('a reply waiting in Actions hides the mail and the chat it answers (shown once, as waiting for approval)', !ids.includes('mail:a:INBOX:3') && !ids.includes('wa:Family') && ids.includes('act:q1') && ids.includes('act:q2'));
check('a sent item is not in the list', !ids.includes('act:q3'));
check('a send that failed first, then urgent, then people waiting on you (higher priority, then oldest), then approvals, then chases', ids.join(' ') === 'act:q2 mail:a:INBOX:2 mail:a:INBOX:1 wa:Piet (plumber) act:q1 chase:<s1@example.test>', ids.join(' '));
const failed = r.rows.find(x => x.id === 'act:q2');
check('a failed send says why and is marked', failed.failed && /^Not sent: WhatsApp is not signed in/.test(failed.text) && failed.channel === 'whatsapp' && failed.who === 'Family');
check('each row says who, what, how long and where to go', (() => { const a = r.rows.find(x => x.id === 'mail:a:INBOX:1'); return a.who === 'Anna Client' && /quote by Friday/.test(a.text) && a.days === 2 && a.waited === '2 days' && a.kindLabel === 'Waiting for your answer' && a.channelLabel === 'Email' && a.go.page === 'email' && a.go.tab === 'today'; })());
check('a WhatsApp row opens WhatsApp in Today; a chase opens Follow-ups; an approval opens Actions', r.rows.find(x => x.id === 'wa:Piet (plumber)').go.part === 'whatsapp' && r.rows.find(x => x.kind === 'chase').go.tab === 'triage' && failed.go.page === 'actions');
check('no summary: the sender and the subject or the last message stand in', follow.compose({ mail: { ready: true, needs: [mail.needs[2]] }, wa: { needs: [wa.needs[1]] }, now }).rows.map(x => `${x.who}|${x.text}`).join(' ; ') === 'Ben|Lunch? ; Family|Dad: can you call me please?');
check('counts by kind and by channel', r.counts.answer === 3 && r.counts.approve === 2 && r.counts.chase === 1 && r.counts.urgent === 2 && r.counts.failed === 1 && r.channels.find(c => c.id === 'email').n === 4 && r.channels.find(c => c.id === 'whatsapp').n === 2, JSON.stringify([r.counts, r.channels]));
// Instagram and Facebook are prepared: rows handed in by a reader join the same list, personal and business alike.
const soc = follow.compose({ wa, now, social: [
  { channel: 'instagram', id: 't1', who: 'mia.model', text: 'Are you free on the 14th?', since: '2026-12-09T10:00:00Z', priority: 2, account: '@studio.example', accountType: 'business' },
  { channel: 'facebook', id: 't2', who: 'Jan Test', text: 'Price list please', since: '2026-12-06T10:00:00Z', account: 'Jan (personal)', accountType: 'whatever' },
  { channel: 'tiktok', id: 't3', who: 'x', text: 'y' }, { channel: 'instagram', id: '', who: 'no id' }, { channel: 'facebook', id: 't4', who: '  ' }, null] });
const ig = soc.rows.find(x => x.id === 'instagram:t1'), fb = soc.rows.find(x => x.id === 'facebook:t2');
check('Instagram and Facebook rows join the list, each with its account and whether it is personal or business', soc.rows.length === 4 && ig.channelLabel === 'Instagram' && ig.accountType === 'business' && ig.account === '@studio.example' && ig.kindLabel === 'Waiting for your answer' && fb.accountType === 'personal' && fb.days === 4, JSON.stringify(soc.rows.map(x => [x.id, x.accountType])));
check('an unknown channel or a row without an id or a name is left out', !soc.rows.some(x => /tiktok|t4/.test(x.id)) && soc.channels.find(c => c.id === 'instagram').n === 1 && soc.channels.find(c => c.id === 'facebook').n === 1);
check('how long, in words', follow.waited(0) === 'today' && follow.waited(1) === 'since yesterday' && follow.waited(9) === '9 days');
const empty = follow.compose({});
check('nothing known yet: an empty list, every channel at 0', empty.channels.length === 4 && empty.rows.length === 0 && empty.counts.all === 0 && empty.channels.every(c => c.n === 0));
check('mail not read yet (not ready) adds nothing and does not fail', follow.compose({ mail: { ready: false, needs: mail.needs }, wa: null, actions: null, followUps: null }).rows.length === 0);
check('long text is cut to fit a row', follow.compose({ wa: { needs: [{ name: 'X', summary: 'word '.repeat(100), seen: now }] }, now }).rows[0].text.length <= 160);

console.log(failures ? `${failures} FAILED` : 'ALL PASS');
process.exit(failures ? 1 : 0);
