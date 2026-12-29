// Actions queue (4.0, PLAN-4 phase 6): prepared messages wait; Approve sends one, Edit changes it, Reject drops it;
// switched-off kinds and payment details refused; a failed send stays waiting with the reason; every step logged.
// WhatsApp Web steps against a stand-in page (never the real WhatsApp): not signed in, ready, sent.
// Usage: node tests/engine/action-queue.cjs
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const q = require('../../electron/action-queue.cjs');
const actions = require('../../electron/actions.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-queue-'));
  const log = [], sent = [];
  let fail = '';
  q.init({ dataDir, privacy: { record: (e) => log.push(e) }, sensitive: actions.sensitive,
    executors: { email: async (it) => { if (fail) throw new Error(fail); sent.push(it); return { note: 'Sent from me@example.test' }; }, whatsapp: async (it) => { sent.push(it); return { note: 'Sent on WhatsApp' }; } } });

  const wa = q.add('whatsapp', { phone: '+27 82 123 4567', name: 'Piet', text: 'Running 10 minutes late.' });
  check('a WhatsApp message waits, number tidied', wa.status === 'waiting' && wa.to[0] === '+27821234567' && q.waiting() === 1);
  check('…and nothing was sent by preparing it', sent.length === 0 && /Waiting for your approval/.test(log.at(-1).reason));
  let err = ''; try { q.add('whatsapp', { phone: '123', text: 'hi' }); } catch (e) { err = e.message; } check('a number without country code is refused', /country code/.test(err));
  err = ''; try { q.add('email', { to: 'not-an-address', text: 'x' }); } catch (e) { err = e.message; } check('an email needs a real address', /email address/.test(err));
  err = ''; try { q.add('whatsapp', { phone: '+27821234567', text: 'My card is 4111 1111 1111 1111' }); } catch (e) { err = e.message; } check('payment details are refused', /payment card/i.test(err));
  err = ''; try { q.add('sms', { to: 'x', text: 'y' }); } catch (e) { err = e.message; } check('other kinds are refused', /Only email, WhatsApp, Instagram and Facebook/.test(err));

  const em = q.add('email', { to: 'ann@example.test', subject: 'Photos', text: 'Hi Ann, they are attached tomorrow.' }, { by: 'assistant' });
  q.edit(em.id, { text: 'Hi Ann, I will send them tomorrow.' });
  check('Edit changes the text and it still waits', q.list().find(x => x.id === em.id).text === 'Hi Ann, I will send them tomorrow.' && q.list().find(x => x.id === em.id).status === 'waiting');
  fail = 'The mail server refused the login.';
  err = ''; try { await q.approve(em.id); } catch (e) { err = e.message; }
  check('a failed send stays waiting, with the reason', /refused the login/.test(err) && q.list().find(x => x.id === em.id).error === fail);
  fail = '';
  const r = await q.approve(em.id);
  check('Approve sends exactly that one item', r.status === 'sent' && sent.length === 1 && sent[0].text === 'Hi Ann, I will send them tomorrow.' && q.waiting() === 1);
  check('the approval and the result are logged', log.some(e => e.allowed && /Approved by you in Actions/.test(e.reason)) && log.some(e => /Done: Sent from/.test(e.reason)));
  err = ''; try { await q.approve(em.id); } catch (e) { err = e.message; } check('a sent item cannot be sent twice', /not waiting/.test(err) && sent.length === 1);
  q.reject(wa.id);
  check('Reject drops it, nothing sent, logged', q.waiting() === 0 && sent.length === 1 && /Rejected by you/.test(log.at(-1).reason));
  check('done and rejected stay in the history', q.list({ all: true }).length === 2);
  q.prune(Date.now() + 31 * 86400000);
  check('history is cleared after 30 days', q.list({ all: true }).length === 0);

  // 5.0: the queue file. A long history never pushes out a message that still waits; a damaged file is kept.
  const first = q.add('whatsapp', { phone: '+27821234567', text: 'The oldest one, still waiting.' });
  for (let i = 0; i < 305; i++) q.reject(q.add('whatsapp', { phone: '+27821234567', text: `Dropped ${i}` }).id);
  check('300 newer ones never push out a message that still waits', q.list().some(x => x.id === first.id) && q.list({ all: true }).length === 300, `${q.waiting()} waiting, ${q.list({ all: true }).length} kept`);
  fs.writeFileSync(path.join(dataDir, 'action-queue.json'), '[{"id":"half a fi');
  q.add('whatsapp', { phone: '+27821234567', text: 'After the damage.' });
  check('a damaged queue file is put aside, not overwritten', q.waiting() === 1 && fs.readdirSync(dataDir).some(f => /^action-queue\.unreadable-.*\.json$/.test(f) && /half a fi/.test(fs.readFileSync(path.join(dataDir, f), 'utf8'))));
  fs.writeFileSync(path.join(dataDir, 'action-queue.json'), '[]');

  // 5.0: while it is being sent it can no longer be changed or rejected: what went out is what the list shows.
  let release; const gate = new Promise(r => { release = r; });
  q.init({ dataDir, privacy: { record: (e) => log.push(e) }, executors: { email: async () => { await gate; return { note: 'Sent' }; } } });
  const slow = q.add('email', { to: 'ann@example.test', subject: 'Slow', text: 'First words.' });
  const sending = q.approve(slow.id);
  err = ''; try { q.edit(slow.id, { text: 'Other words.' }); } catch (e) { err = e.message; }
  let err2 = ''; try { q.reject(slow.id); } catch (e) { err2 = e.message; }
  release(); const gone = await sending;
  check('no edit or reject while it is being sent', /being sent/.test(err) && /being sent/.test(err2) && gone.status === 'sent' && gone.text === 'First words.', `${err} | ${err2} | ${gone.text}`);

  // WhatsApp Web, against a stand-in page.
  const item = { to: ['+27821234567'], name: 'Piet', text: 'Hi & bye' };
  check('the send link carries the number and the text', q.waUrl('https://web.whatsapp.com', item) === 'https://web.whatsapp.com/send?phone=27821234567&text=Hi%20%26%20bye');
  const page = (states) => { let i = 0; const clicks = []; return { clicks, open: async (u) => { page.url = u; }, run: async (code) => { if (code === q.WA_STATE) return states[Math.min(i++, states.length - 1)]; if (/\.click\(\)/.test(code)) { clicks.push('send'); return true; } return clicks.length > 0; } }; };
  let p = page(['loading', 'signin']);
  err = ''; try { await q.whatsappSend(item, { ...p, wait: async () => {} }); } catch (e) { err = e.message; }
  check('not signed in: says to sign in yourself, nothing pressed', /Sign in to WhatsApp Web first|not signed in to WhatsApp yet/.test(err) && !p.clicks.length);
  p = page(['loading', 'loading', 'ready']);
  const ok = await q.whatsappSend(item, { ...p, wait: async () => {} });
  check('signed in: Send is pressed once and the box empties', p.clicks.length === 1 && /Sent on WhatsApp to Piet/.test(ok.note));
  p = page(['loading']);
  err = ''; try { await q.whatsappSend(item, { ...p, wait: async () => {}, timeout: 3000 }); } catch (e) { err = e.message; }
  check('a page that never opens the chat: nothing sent', /did not open the chat/.test(err) && !p.clicks.length);

  // 5.0: one WhatsApp window at a time, and numbers typed the local way.
  let opens = 0; p = page(['loading', 'inactive', 'loading', 'ready']); const open0 = p.open; p.open = async (u) => { opens++; return open0(u); };
  const taken = await q.whatsappSend(item, { ...p, wait: async () => {} });
  check('WhatsApp open in another window: the page is opened again, then sent', opens === 2 && p.clicks.length === 1 && /Sent on WhatsApp/.test(taken.note));
  p = page(['bad-number']);
  err = ''; try { await q.whatsappSend(item, { ...p, wait: async () => {} }); } catch (e) { err = e.message; }
  check('a number WhatsApp does not know: says so with the number, nothing pressed', /does not know the number \+27821234567/.test(err) && !p.clicks.length, err);
  q.init({ dataDir, privacy: { record() {} }, executors: {}, country: () => 'ZA' });
  check('a local number gets this computer\'s country code', q.fullPhone('078 123 4567') === '+27781234567' && q.add('whatsapp', { phone: '0781234567', text: 'hi' }, { by: 'you' }).to[0] === '+27781234567');
  check('…also one already waiting from an older version, in the send link', /phone=27781234567&/.test(q.waUrl('https://web.whatsapp.com', { to: ['0781234567'], text: 'x' })));
  q.init({ dataDir, privacy: { record() {} }, executors: {}, country: () => 'IT' });
  err = ''; try { q.add('whatsapp', { phone: '0781234567', text: 'hi' }); } catch (e) { err = e.message; }
  check('where the country is not known to drop the 0, the full number is asked for', /country code/.test(err));
  // 5.0: Instagram and Facebook: only a reply in a conversation Overwatch has read; 1,000 characters at most.
  err = ''; try { q.add('instagram', { name: 'mia', text: 'Hi' }); } catch (e) { err = e.message; } check('an Instagram message with no conversation is refused', /only be a reply in a conversation/.test(err));
  err = ''; try { q.add('facebook', { thread: 't1', name: 'Jan Test', text: 'x'.repeat(1001) }); } catch (e) { err = e.message; } check('a Facebook message over 1,000 characters is refused', /at most 1,000/.test(err));
  const igItem = q.add('instagram', { thread: 'instagram:1:c1', name: '@mia.model', text: ' Yes, the 14th works. ' }, { by: 'you' });
  check('an Instagram reply waits with its conversation, the name and your words', igItem.status === 'waiting' && igItem.thread === 'instagram:1:c1' && igItem.to[0] === '@mia.model' && igItem.text === 'Yes, the 14th works.');
  check('editing it keeps the conversation', q.edit(igItem.id, { text: 'Yes, 14th at 9.' }).thread === 'instagram:1:c1');
  q.reject(igItem.id);
  fs.rmSync(dataDir, { recursive: true, force: true });
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.log('FAIL crashed — ' + e.stack); process.exit(1); });
