// 5.0: Instagram and Facebook in Mail → Today, in the real window, against mock Ollama and a stand-in for Meta's API
// (tests/meta-test-server.cjs, started here on port 11640; never Meta, never a real account). Not connected: the
// guide and the place for the token. A wrong token is refused in the dialog. Connected: who waits for your answer,
// a reply through Actions (queued, rejected, sent), the 24-hour rule, Follow up on Home, and disconnecting.
// Usage: node tests/ui/social.mjs <devtools port>
// Needs: node tests/mock-ollama.mjs, and the app on a test profile (tests\run\restart-mock.ps1 does both).
import { createRequire } from 'node:module';
const { start, IG_TOKEN, PAGE_TOKEN, PAGE_ID, IG_ID } = createRequire(import.meta.url)('../meta-test-server.cjs');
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
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 15000, ...args) => { for (let t = 0; t < ms; t += 250) { const v = await page(fn, ...args).catch(() => null); if (v) return v; await wait(250); } return null; };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + String(extra).replace(/\s+/g, ' ').slice(0, 260) : ''}`); if (!ok) failures++; };
const card = (o) => ({ content: JSON.stringify({ tasks: [], ...o }) });

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-mock/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
const api = await start(11640);
await mock('/mock/reset');
await page(async (url) => {
  window.confirm = () => true;
  await ollamaDesktop.meta.testBase(url);
  for (const a of (await ollamaDesktop.meta.status()).accounts) await ollamaDesktop.meta.disconnect(a.id);
  for (const q of await ollamaDesktop.queue.list()) await ollamaDesktop.queue.reject(q.id);
  await ollamaDesktop.meta.settings({ every: 0 });
  return true;
}, api.url);

// ---------- not connected: it is in the menu, says what it is, and shows the steps ----------
check('Instagram & Facebook is in the menu', await page(() => !!$('#appNav [data-page="social"]')));
await page(() => { $('#appNav [data-page="social"]').click(); return true; });
const off = await until(() => shell.page === 'email' && $('#tdSocial [data-social-connect="instagram"]') && $('#tdSocial').innerText);
check('Today says it is not connected, that no password is asked, and offers both', !!off && /not connected yet/.test(off) && /never asks for your password/.test(off) && /Connect a Facebook Page/.test(off), off?.slice(0, 200));
await page(() => { $('#tdSocial [data-social-connect="instagram"]').click(); return true; });
const dlg = await until(() => !$('#metaModal').classList.contains('hidden') && { title: $('#metaTitle').textContent, steps: [...$('#metaSteps').children].map(li => li.innerText), pageField: !$('#metaPageField').classList.contains('hidden'), type: $('#metaToken').type });
check('the Instagram dialog gives the steps in order, and the token field hides what is typed', dlg && dlg.title === 'Connect Instagram' && dlg.steps.length >= 6 && /professional account/.test(dlg.steps[0]) && /Generate token/.test(dlg.steps.join(' ')) && /Allow access to messages/.test(dlg.steps.join(' ')) && !dlg.pageField && dlg.type === 'password', JSON.stringify(dlg?.steps?.slice(0, 2)));
await page(() => { $('#metaToken').value = 'WRONGTOKEN0123456789WRONGTOKEN'; $('#metaForm').requestSubmit(); return true; });
const bad = await until(() => !$('#metaError').classList.contains('hidden') && $('#metaError').textContent);
check('a token Meta refuses: the dialog stays open and says so plainly', /no longer accepts the access token/.test(bad || '') && await page(async () => !$('#metaModal').classList.contains('hidden') && !(await ollamaDesktop.meta.status()).accounts.length), bad);

// ---------- connected ----------
await mock('/mock/script', { replies: [
  card({ summary: 'Mia asks if you can shoot on the 14th; she needs to know by tomorrow.', needs_reply: true, priority: 'urgent', replies: ['Yes, the 14th works.', 'Sorry, I am booked that day.'] }),
  card({ summary: 'An old client asks for the price list.', needs_reply: true, priority: 'normal', replies: ['I will send it today.'] }),
  card({ summary: 'Jan asks whether you do family shoots on Sundays.', needs_reply: true, priority: 'normal', replies: ['Yes, we do.'] })] });
await page(async (ig, pg, pid) => { closeModal($('#metaModal')); await ollamaDesktop.meta.connect({ channel: 'instagram', token: ig }); await ollamaDesktop.meta.connect({ channel: 'facebook', token: pg, pageId: pid }); await ollamaDesktop.meta.read({}); await renderSocialToday(); return true; }, IG_TOKEN, PAGE_TOKEN, PAGE_ID);
const shown = await until(() => $$('#tdSocial .td-card').length === 3 && { text: $('#tdSocial').innerText, first: $('#tdSocial .td-card').innerText, accts: $('#tdSocial .td-social-accts').innerText });
check('Today shows who waits, urgent first, with the channel, the summary, the message and replies', !!shown && /@mia\.model/.test(shown.first) && /Urgent/.test(shown.first) && /Instagram/.test(shown.first) && /14th/.test(shown.first) && /Yes, the 14th works\./.test(shown.first) && /Jan Test/.test(shown.text), shown?.first);
check('both accounts are named, each with Disconnect', !!shown && /Instagram @studio\.example/.test(shown.accts) && /Facebook Example Studio/.test(shown.accts) && (await page(() => $$('#tdSocial [data-social-off]').length)) === 2, shown?.accts);
check('a message older than 24 hours has no reply button and says why', await page(() => { const c = $$('#tdSocial .td-card').find(x => /old\.client/.test(x.innerText)); return !c.querySelector('[data-social-own]') && !c.querySelector('.td-quick') && /More than 24 hours/.test(c.innerText) && !!c.querySelector('[data-social-done]'); }));
check('the token is nowhere on the page', await page((t) => !document.documentElement.innerHTML.includes(t) && $('#metaToken').value === '', IG_TOKEN));

// A reply: checked by you, then it waits in Actions; rejected it asks for you again; approved it is sent.
const miaKey = `instagram:${IG_ID}:ig_c1`;
await page(() => { $('#tdSocial [data-social-quick="0:0"]').click(); return true; });
await until(() => !$('#textModal').classList.contains('hidden') && $('#textModalInput').value === 'Yes, the 14th works.');
await page(() => { $('#textModalInput').value = 'Yes, the 14th works. 9:00?'; $('#textModalOk').click(); return true; });
const q = await until(async () => (await ollamaDesktop.queue.list()).find(x => x.kind === 'instagram'));
check('the reply waits in Actions as an Instagram message; nothing sent', q && q.text === 'Yes, the 14th works. 9:00?' && q.name === '@mia.model' && api.sent.length === 0, JSON.stringify(q));
const st = async () => page(async () => ({ needs: (await ollamaDesktop.meta.brief()).needs.map(x => x.who), queued: (await ollamaDesktop.meta.brief()).queued.map(x => x.who), rows: (await ollamaDesktop.follow.list()).rows.filter(r => ['instagram', 'facebook'].includes(r.channel)).map(r => `${r.channel}:${r.kind}:${r.who}`) }));
let s = await st();
check('queued: waiting for your approval, once, in Today and in Follow up', s.queued.includes('@mia.model') && !s.needs.includes('@mia.model') && s.rows.includes('instagram:approve:@mia.model') && !s.rows.includes('instagram:answer:@mia.model') && s.rows.includes('facebook:answer:Jan Test'), JSON.stringify(s));
await page(() => { showPage('actions'); return true; });
check('Actions shows it as Instagram, to her', !!await until(() => /Instagram\s+to\s+@mia\.model/.test($("#actQueue")?.innerText || "")), await page(() => $('#actQueue').innerText.slice(0, 120)));
await page(async (id) => { await ollamaDesktop.queue.reject(id); return true; }, q.id);
s = await st();
check('rejected: nothing sent, and she waits for your answer again', api.sent.length === 0 && s.needs.includes('@mia.model') && !s.queued.length, JSON.stringify(s));
const q2 = await page(async (key) => ollamaDesktop.meta.reply({ key, text: 'Yes, the 14th works.' }), miaKey);
const ok = await page(async (id) => { try { return (await ollamaDesktop.queue.approve(id)).result; } catch (e) { return 'ERR ' + e.message; } }, q2.id);
s = await st();
check('approved: sent once through the stand-in, and the conversation is answered', /Sent on Instagram to @mia\.model/.test(ok) && api.sent.length === 1 && api.sent[0].to === '9001' && api.sent[0].text === 'Yes, the 14th works.' && !s.needs.includes('@mia.model') && !s.rows.some(r => /mia/.test(r)), `${ok} ${JSON.stringify(s)}`);
const late = await page(async (key) => { try { const it = await ollamaDesktop.meta.reply({ key, text: 'Here it is.' }); try { await ollamaDesktop.queue.approve(it.id); return 'sent'; } catch (e) { await ollamaDesktop.queue.reject(it.id); return e.message; } } catch (e) { return e.message; } }, `instagram:${IG_ID}:ig_c2`);
check('a reply after 24 hours is not sent, and says to answer in the app', /within 24 hours/.test(late) && api.sent.length === 1, late);

// ---------- Follow up on Home ----------
await page(() => { showPage('home'); renderHomeFollow(); return true; });
const home = await until(() => { const rows = $$('#homeFollow .hf-row'); return rows.some(r => /Jan Test/.test(r.innerText)) && { jan: rows.find(r => /Jan Test/.test(r.innerText)).innerText, chips: $$('#homeFollow .hf-chip').map(c => c.textContent.trim()) }; });
check('Home → Follow up lists Facebook and Instagram rows with the account, marked as a business account', home && /Facebook/.test(home.jan) && /Example Studio · business account/.test(home.jan) && home.chips.some(c => /^Facebook/.test(c)) && home.chips.some(c => /^Instagram/.test(c)), JSON.stringify(home));
await page(() => { $$('#homeFollow .hf-row').find(r => /Jan Test/.test(r.innerText)).querySelector('.hf-go').click(); return true; });
check('the row opens Mail → Today', !!await until(() => shell.page === 'email' && $('#tdSocial .td-card')));

// ---------- the privacy log, and disconnecting ----------
const logged = await page(async () => JSON.stringify((await ollamaDesktop.privacy?.recent?.()) || []));
check('the privacy log has the connection and the reads, and no token', (logged === '[]' || (/Connected Instagram as @studio\.example/.test(logged) && /Read Instagram/.test(logged))) && !logged.includes(IG_TOKEN) && !logged.includes(PAGE_TOKEN));
await page(() => { $$('#tdSocial [data-social-off]').forEach(b => b.click()); return true; });
check('Disconnect removes the accounts and what was read; Today offers Connect again', !!await until(async () => !(await ollamaDesktop.meta.status()).accounts.length && !(await ollamaDesktop.meta.brief()).needs.length && $('#tdSocial [data-social-connect="instagram"]')));
check('no script errors', errors.length === 0, errors.join(' | '));

await page(async () => { for (const x of await ollamaDesktop.queue.list()) await ollamaDesktop.queue.reject(x.id); await ollamaDesktop.meta.testBase(''); await ollamaDesktop.meta.settings({ every: 30 }); showPage('home'); return true; });
await api.close();
console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
ws.close();
process.exit(failures ? 1 : 0);
