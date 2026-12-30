// 4.1 (PLAN-5 phases 3 and 4): WhatsApp in Mail → Today and the morning brief on Home, in the real window, against
// mock Ollama and a stand-in WhatsApp Web (port 11620; never the real WhatsApp). The chat list is read without
// opening chats; a reply waits in Actions and, approved, goes to that chat by its name.
// Usage: node tests/ui/wa-brief.mjs <devtools port>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile started with OLLAMA_CHAT_WHATSAPP_URL=http://127.0.0.1:11620
// (tests\run\restart-mock.ps1 does both).
import http from 'node:http';
const [port = '9335'] = process.argv.slice(2);
const MOCK = 'http://127.0.0.1:11500';
const mock = async (route, body) => (await fetch(MOCK + route, { method: 'POST', body: JSON.stringify(body || {}) })).json();
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page' && !/^devtools/.test(t.url)).webSocketDebuggerUrl);
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text); };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await cdp('Runtime.enable');
const page = async (fn, ...args) => { const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true }); if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text); return res.result?.result?.value; };
if (!/testdata/i.test((await page(async () => ollamaDesktop.appInfo())).dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }   // never someone's own profile
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000, ...args) => { for (let t = 0; t < ms; t += 250) { const v = await page(fn, ...args).catch(() => null); if (v) return v; await wait(250); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 240) : ''}`); if (!ok) failures++; };

// ---------- a stand-in WhatsApp Web: the chat list, and a chat when its row is clicked ----------
let signedIn = false; const sent = []; const opened = [];
let chats = [
  { name: 'Piet (plumber)', preview: 'Urgent: can I come at 8 tomorrow for the geyser?', unread: 2, time: '07:12' },
  { name: 'Family', preview: 'Mom: look at this photo', unread: 5, time: '06:50' },
  { name: 'Ann', preview: 'Could you please bring the projector on Friday?', unread: 1, time: '06:40' },
  { name: 'Bank Alerts', preview: 'Reply with the OTP we sent to keep your account open', unread: 1, time: '06:00' },
  { name: 'Old friend', preview: 'Thanks!', unread: 0, time: 'Yesterday' }
];
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const listHtml = () => `<div id="side"><div aria-label="Chat list" role="grid">${chats.map(c => `<div role="listitem" tabindex="0" data-chat="${esc(c.name)}"><div><span dir="auto" title="${esc(c.name)}">${esc(c.name)}</span><div>${esc(c.time)}</div></div><div><span title="${esc(c.preview)}">${esc(c.preview)}</span>${c.unread ? `<span aria-label="${c.unread} unread message${c.unread === 1 ? '' : 's'}">${c.unread}</span>` : ''}</div></div>`).join('')}</div></div>`;
const app = `<script>
  document.addEventListener('click', (e) => {
    const row = e.target.closest('[data-chat]'); if (!row) return;
    const name = row.dataset.chat; fetch('/opened?name=' + encodeURIComponent(name), { method: 'POST' });
    document.getElementById('main').innerHTML = '<header><span dir="auto" title="' + name.replace(/"/g, '&quot;') + '">' + name + '</span></header><footer><div contenteditable="true" id="box"></div><button aria-label="Send" id="send">Send</button></footer>';
    document.getElementById('send').onclick = () => { const box = document.getElementById('box'); fetch('/sent?name=' + encodeURIComponent(name), { method: 'POST', body: box.innerText }); box.innerText = ''; };
  });
</script>`;
const wa = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/sent') { let b = ''; req.on('data', c => b += c); req.on('end', () => { sent.push({ name: u.searchParams.get('name'), text: b }); res.end('ok'); }); return; }
  if (u.pathname === '/opened') { opened.push(u.searchParams.get('name')); return res.end('ok'); }
  res.setHeader('Content-Type', 'text/html');
  if (!signedIn) return res.end('<title>WhatsApp</title><meta http-equiv="refresh" content="1"><p>Use WhatsApp on your computer</p><canvas aria-label="Scan this QR code to link a device!" width="200" height="200"></canvas>');
  res.end(`<title>WhatsApp</title>${listHtml()}<div id="main"></div>${app}`);
});
await new Promise(r => wa.listen(11620, '127.0.0.1', r));

await mock('/mock/reset');
await page(async () => { for (const t of [...brState.tabs]) brClose(t.id); await ollamaDesktop.wa.forget(); await ollamaDesktop.brief.settings({ time: '' }); for (const q of await ollamaDesktop.queue.list()) await ollamaDesktop.queue.reject(q.id); return true; });

// ---------- 4.1 beta 5: no switch and no setup dialog; WhatsApp is in the menu ----------
await page(() => { mail.nextTab = 'today'; showPage('email'); return true; });
check('Today shows Sign in to WhatsApp straight away (nothing to switch on)', !!await until(() => $('#waSignIn') && /Linked devices/.test($('#tdWa').innerText) && !$('#waSwitch'), 10000));
check('WhatsApp and Browser are in the menu', await page(() => !!$('#appNav [data-page="whatsapp"]') && !!$('#appNav [data-page="browser"]')));
await page(() => { $('#appNav [data-page="whatsapp"]').click(); return true; });
check('WhatsApp in the menu opens WhatsApp Web and says what to do on the phone', !!await until(() => shell.page === 'browser' && !$('#waBar').classList.contains('hidden') && /Link a device/.test($('#waBarText').innerText), 20000), await page(() => $('#waBarText').innerText));
check('it reads every 30 minutes unless you choose otherwise; waiting for the sign-in', await page(async () => { const c = await ollamaDesktop.wa.check(), b = await ollamaDesktop.wa.brief(); return b.settings.every === 30 && c.state === 'signin' && !c.linked; }));
await page(() => { $('#waBarCancel').click(); return true; });
check('Cancel puts the line away', await page(() => $('#waBar').classList.contains('hidden')));
await page(() => { showPage('home'); return true; });
await until(() => /Sign in/.test($('#homeWa')?.innerText || ''));
await page(() => { $('#homeWa').click(); return true; });
await until(() => /Link a device/.test($('#waBarText').innerText) && !$('#waBar').classList.contains('hidden'), 20000);
check('started again from Home: the same tab is used', (await page(() => brState.tabs.filter(t => /11620/.test(t.url)).length)) === 1);
signedIn = true;
check('signed in on the phone: the chat list is read and shown in Today by itself', !!await until(() => shell.page === 'email' && mail.tab === 'today' && $('#waBar').classList.contains('hidden') && /Piet/.test($('#tdWa').innerText), 30000));
check('…no chat was opened', opened.length === 0);
await page(() => { showPage('home'); return true; });
check('Home says WhatsApp is on', !!await until(() => /On/.test($('#homeWa')?.innerText || '')));
await page(() => { $('#appNav [data-page="whatsapp"]').click(); return true; });
check('signed in: WhatsApp in the menu goes to what was read (Mail → Today)', !!await until(() => shell.page === 'email' && mail.tab === 'today' && /Piet/.test($('#tdWa').innerText), 10000));
check('there is no Turn off; Forget what was read is there', await page(() => !$('#waOff') && !!$('#waForget')));
await page(async () => { window.confirm = () => true; await waForget(); for (const t of [...brState.tabs]) brClose(t.id); return true; });
check('Forget: what was read is gone from this computer', await page(async () => { const b = await ollamaDesktop.wa.brief(); return !b.needs.length && !b.tasks.length && !b.settings.linked; }));
signedIn = false;

// ---------- signed out, then signed in ----------
const readBefore = (await page(async () => ollamaDesktop.wa.brief())).status.readThisRun;
await page(async () => { return true; });
const signin = await page(async () => { try { await ollamaDesktop.wa.scan({}); return ''; } catch (e) { return e.message; } });
check('signed out of WhatsApp Web: sign in first', /Sign in to WhatsApp Web first|not signed in to WhatsApp yet/.test(signin), signin);
// 4.1 beta 3: switched on but never signed in (the owner's case): Sign in to WhatsApp is the one thing shown, on Home too.
await page(() => { showPage('email'); switchMailTab('today'); return true; });
check('on, not signed in: Today shows Sign in to WhatsApp, with the phone steps', !!await until(() => $('#waSignIn') && /Linked devices/.test($('#tdWa').innerText) && !$('#waRun'), 10000));
await page(() => { showPage('home'); return true; });
check('…and Home says Sign in', !!await until(() => /Sign in/.test($('#homeWa')?.innerText || '')));
await page(() => { $('#homeWa').click(); return true; });
check('…which opens WhatsApp Web with the code and the phone steps', !!await until(() => shell.page === 'browser' && /Link a device/.test($('#waBarText').innerText) && !$('#waBar').classList.contains('hidden'), 20000));
await page(() => { $('#waBarCancel').click(); for (const t of [...brState.tabs]) brClose(t.id); return true; });
await page(() => { showPage('email'); switchMailTab('today'); return true; });
await until(() => $('#waSignIn'), 10000);
await page(() => { $('#waSignIn').click(); return true; });
check('Sign in to WhatsApp in Today opens it too', !!await until(() => shell.page === 'browser' && /Link a device/.test($('#waBarText').innerText), 20000));
signedIn = true;
check('scanned: the chat list is read and Today shows it, by itself', !!await until(() => shell.page === 'email' && /Piet/.test($('#tdWa').innerText) && $('#waRun') && !$('#waSignIn'), 30000));
await page(() => { for (const t of [...brState.tabs]) brClose(t.id); return true; });
const st = { ...await page(async () => ollamaDesktop.wa.scan({})), ...await page(async () => (await ollamaDesktop.wa.brief()).status) };
check('the chat list is read: four chats unread, each new message read once', st.unread === 4 && st.readThisRun === readBefore + 4 && st.waiting === 0, JSON.stringify(st));
check('…no chat was opened (nothing marked read)', opened.length === 0, opened.join(','));
const b = await page(async () => ollamaDesktop.wa.brief());
const piet = b.needs.find(c => c.name === 'Piet (plumber)');
check('Piet waits for your answer, urgent, with replies', piet && piet.priority === 3 && piet.replies.length === 2, JSON.stringify(piet));
check('Ann: a to-do from the chat', b.tasks.some(t => t.chat === 'Ann' && /Bring the projector on friday/i.test(t.text)), JSON.stringify(b.tasks));
check('the OTP message is a possible scam, with nothing to send', b.needs.some(c => c.name === 'Bank Alerts' && c.flagged && !c.replies.length));
check('the family photo needs nothing', b.other.some(c => c.name === 'Family'));
const notes = await page(async () => ollamaDesktop.notices());
check('urgent on WhatsApp: a notification (recorded on test profiles)', notes.some(n => /Urgent on WhatsApp: Piet/.test(n.title) && n.open?.part === 'whatsapp'), JSON.stringify(notes.map(n => n.title)));
const log = await page(async () => (await ollamaDesktop.privacy.report()).recent.filter(e => /chat list/.test(e.destination || '')).map(e => e.reason));
check('each read of the chat list is in the privacy log', log.some(r => /4 chat\(s\) with unread messages/.test(r)), JSON.stringify(log));
await page(async () => ollamaDesktop.wa.scan({}));
check('reading again: nothing new for the model', (await page(async () => ollamaDesktop.wa.brief())).status.readThisRun === readBefore + 4);

// ---------- the morning brief on Home ----------
await page(() => { showPage('home'); return true; });
const hb = await until(() => !$('#homeBrief').classList.contains('hidden') && $('#homeBrief .hb-list') && $('#homeBrief').innerText);
check('Home shows the brief: the greeting, and what needs you across mail and WhatsApp', !!hb && /Your day/.test(hb) && /Good (morning|afternoon|evening)\./.test(hb) && /WhatsApp chat/.test(hb), hb?.slice(0, 300));
check('…to-dos from chats are in it', /thing(s)? to do/.test(hb || '') && /Bring the projector/i.test(hb || ''));
const today = await page(async () => ollamaDesktop.brief.today());
check('…the same words to read aloud', today.spoken.startsWith(today.title) && today.sections.length >= 2, today.spoken.slice(0, 200));

// ---------- in Today ----------
await page(() => { mail.nextTab = 'today'; showPage('email'); renderToday(); return true; });
const shown = await until(() => document.querySelector('#tdWa [data-wa-quick]') && $('#tdWa').innerText);
check('Today shows WhatsApp: who, the summary, the last message and replies', !!shown && /Piet \(plumber\)/.test(shown) && /geyser/.test(shown) && /Yes, see you then!/.test(shown) && /Bring the projector/i.test(shown), shown?.slice(0, 300));
// A reply: you check it, then it waits in Actions; approved, it goes to that chat by its name.
await page(() => { document.querySelector('#tdWa [data-wa-quick="0:0"]').click(); return true; });
await until(() => !$('#textModal').classList.contains('hidden') && $('#textModalInput').value === 'Yes, see you then!');
await page(() => { $('#textModalInput').value = 'Yes, see you at 8!'; $('#textModalOk').click(); return true; });
const q = await until(async () => (await ollamaDesktop.queue.list()).find(x => x.chat === 'Piet (plumber)'));
check('the reply waits in Actions, to the chat by its name, with your words; nothing sent', q && q.text === 'Yes, see you at 8!' && q.kind === 'whatsapp' && sent.length === 0, JSON.stringify(q));
check('…and Piet no longer waits in Today', !!await until(async () => !(await ollamaDesktop.wa.brief()).needs.some(c => c.name === 'Piet (plumber)')));
// 5.0: a reply that only waits is not "replied". It shows as waiting for your approval (Today, and Follow up on
// Home); rejected, the chat asks for you again; only a reply that was really sent closes it.
const waRows = async () => page(async () => ({ queued: (await ollamaDesktop.wa.brief()).queued.map(c => c.name), needs: (await ollamaDesktop.wa.brief()).needs.map(c => c.name), rows: (await ollamaDesktop.follow.list()).rows.filter(r => r.channel === 'whatsapp').map(r => `${r.kind}:${r.who}`) }));
let fu = await waRows();
check('…it is listed as waiting for your approval, once', fu.queued.includes('Piet (plumber)') && fu.rows.includes('approve:Piet (plumber)') && !fu.rows.includes('answer:Piet (plumber)'), JSON.stringify(fu));
await page(() => { showPage('home'); renderHomeFollow(); return true; });
const card = await until(() => { const h = $('#homeFollow'); return h.querySelector('.hf-row') && { text: h.innerText, chips: [...h.querySelectorAll('.hf-chip')].map(c => c.textContent.trim()), rows: h.querySelectorAll('.hf-row').length }; });
check('Home → Follow up shows it with the channel, who and what is waited for', card && /WhatsApp/.test(card.text) && /Piet \(plumber\)/.test(card.text) && /Waiting for your approval/.test(card.text) && /^All/.test(card.chips[0]), JSON.stringify(card));
await page(() => { [...document.querySelectorAll('#homeFollow .hf-chip')].find(c => /^WhatsApp/.test(c.textContent)).click(); return true; });
check('the WhatsApp chip shows only WhatsApp rows', !!await until(() => { const r = [...document.querySelectorAll('#homeFollow .hf-row')]; return r.length && r.every(x => x.querySelector('.hf-ch').textContent === 'WhatsApp') && document.querySelector('#homeFollow .hf-chip.on')?.textContent.startsWith('WhatsApp'); }));
await page(() => { [...document.querySelectorAll('#homeFollow .hf-row')].find(r => /Piet/.test(r.textContent)).querySelector('.hf-go').click(); return true; });
check('a row waiting for approval opens Actions', !!await until(() => shell.page === 'actions'));
await page(async (id) => { await ollamaDesktop.queue.reject(id); return true; }, q.id);
fu = await waRows();
check('rejected: nothing sent, and Piet waits for your answer again', sent.length === 0 && fu.needs.includes('Piet (plumber)') && !fu.queued.length && fu.rows.includes('answer:Piet (plumber)') && !fu.rows.includes('approve:Piet (plumber)'), JSON.stringify(fu));
await page(async () => { await ollamaDesktop.wa.reply({ name: 'Piet (plumber)', text: 'Yes, see you at 8!' }); mail.nextTab = 'today'; showPage('email'); return true; });
const q2 = await until(async () => (await ollamaDesktop.queue.list()).find(x => x.chat === 'Piet (plumber)'));
const ok = await page(async (id) => { try { return (await ollamaDesktop.queue.approve(id)).result; } catch (e) { return 'ERR ' + e.message; } }, q2.id);
fu = await waRows();
check('sent: the chat is answered and leaves Follow up', !fu.queued.length && !fu.needs.includes('Piet (plumber)') && !fu.rows.some(r => /Piet/.test(r)) && await page(async () => (await ollamaDesktop.wa.brief(), true)), JSON.stringify(fu));
check('approved: sent once, to Piet\'s chat, with your words', /Sent on WhatsApp to Piet/.test(ok) && sent.length === 1 && sent[0].name === 'Piet (plumber)' && sent[0].text === 'Yes, see you at 8!', `${ok} ${JSON.stringify(sent)}`);
const ghost = await page(async () => { const it = await ollamaDesktop.queue.add({ kind: 'whatsapp', chat: 'Nobody here', text: 'Hi' }); try { await ollamaDesktop.queue.approve(it.id); return 'sent'; } catch (e) { await ollamaDesktop.queue.reject(it.id); return e.message; } });
check('a chat not in the list: nothing sent, and it says so', /No chat called "Nobody here"/.test(ghost) && sent.length === 1, ghost);
await page(() => { renderWaToday(); return true; });
await until(() => document.querySelector('#tdWa [data-wa-done]'));
await page(() => { document.querySelector('#tdWa [data-wa-done]').click(); return true; });
check('Done: the chat stops asking for you', !!await until(async () => (await ollamaDesktop.wa.brief()).needs.length === 1));
// Read on the phone: gone from Today without Overwatch opening it.
chats = chats.map(c => c.name === 'Ann' ? { ...c, unread: 0 } : c);
await page(async () => ollamaDesktop.wa.scan({}));
check('a chat you read on your phone stops asking for you', !(await page(async () => ollamaDesktop.wa.brief())).other.some(c => c.name === 'Ann'));

// ---------- the morning brief: what is left ----------
await page(() => { showPage('home'); return true; });
await until(() => $('#homeBrief .hb-list'));
await page(() => { document.querySelector('#homeBrief [data-hb]').click(); return true; });
check('a line opens where it is about', !!await until(() => shell.page === 'email' && mail.tab === 'today'));
await page(() => { showPage('home'); return true; });
await until(() => $('#hbTime'));
await page(async () => { $('#hbTime').value = '06:00'; $('#hbTime').dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 400)); return true; });
check('the time for the morning notification is kept', (await page(async () => (await ollamaDesktop.brief.today()).settings.time)) === '06:00');
// Any time already past today (00:00), so the check does not depend on when the test runs. The app's own minute
// timer may get there first; either way there is exactly one notification and a second check adds none.
await page(async () => ollamaDesktop.brief.settings({ time: '00:00' }));
const fired = await page(async () => [await ollamaDesktop.brief.check(), await ollamaDesktop.brief.check()]);
const n2 = await page(async () => (await ollamaDesktop.notices()).filter(n => n.title === 'Your morning brief'));
check('at the time: one notification a day, saying what is in the brief, opening Home', fired[1] === false && n2.length === 1 && n2[0].open.page === 'home' && /need your answer|to do/.test(n2[0].body), JSON.stringify(n2));

// ---------- clean up ----------
await page(async () => { await ollamaDesktop.wa.forget(); await ollamaDesktop.brief.settings({ time: '' }); return true; });
check('no script errors', errors.length === 0, errors.join(' | '));
wa.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
ws.close();
process.exit(failures ? 1 : 0);
