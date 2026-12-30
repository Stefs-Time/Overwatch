// 4.1 (PLAN-5 phase 3): WhatsApp in Mail → Today. What the WhatsApp brain found in your chat list (from its store:
// no model, nothing opened in WhatsApp): chats waiting for your answer with replies ready, to-dos, and the rest of the
// unread chats in a line each. A reply goes to Actions and waits for your approval there.
const waToday = { brief: null, busy: false };

async function renderWaToday() {
  const host = $('#tdWa'); if (!host || !desktop?.wa) return;
  let b;
  try { b = await desktop.wa.brief(); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(mailErr(e))}</p>`; return; }
  waToday.brief = b;
  // 4.1 beta 3: this computer is not signed in yet: that comes first, as the one thing to do. (4.1 beta 5: there is
  // no switch any more; WhatsApp is always there.)
  if (!b.settings?.linked) {
    host.innerHTML = `<section class="mt-sec td-sec td-wa" data-td="whatsapp"><details open><summary><b>WhatsApp</b> <small>not signed in yet</small></summary>
      <div class="wa-signin"><p><b>Sign in once, with your phone.</b> Overwatch opens WhatsApp Web and shows the code. On your phone open WhatsApp → Settings → Linked devices → Link a device, and point it at the code. Overwatch then reads your chat list by itself.</p>
      <p><button type="button" id="waSignIn">Sign in to WhatsApp</button></p>
      ${waToday.error ? `<p class="help-note" role="alert">${esc(waToday.error)}</p>` : ''}</div></details></section>`;
    $('#waSignIn').onclick = () => waSignIn().catch(e => toast(mailErr(e)));
    return;
  }
  const c = b.counts || {};
  const when = b.scanned ? tdAt(b.scanned) : '';
  const st = b.status || {};
  const note = waToday.busy ? 'Reading your chat list…' : st.waiting ? `Reading ${plural(st.waiting, 'new message')}…` : st.lastError ? `Last try: ${st.lastError}` : when ? `Chat list read ${when}.` : 'Not read yet.';
  const card = (x, i) => `<li class="td-card${x.priority >= 3 ? ' urgent' : x.priority === 2 ? ' high' : ''}${x.flagged ? ' flagged' : ''}" data-wa="${i}">
      <div class="td-top">${TD_PRIORITY[x.priority] ? `<span class="td-chip">${TD_PRIORITY[x.priority]}</span>` : ''}<b>${esc(x.name)}</b>${x.group ? '<span class="td-subj">group</span>' : ''}<small>${esc(x.time)}${x.unread > 1 ? ` · ${x.unread} unread` : ''}</small></div>
      <p class="td-sum">${x.summary ? esc(x.summary) : '<i>Not summed up. Read it on your phone.</i>'}</p>
      <p class="td-preview"><small>“${esc(x.preview)}”</small></p>
      ${x.replies.length ? `<div class="td-replies">${x.replies.map((r, j) => `<button type="button" class="td-quick" data-wa-quick="${i}:${j}" title="You can change it; it then waits in Actions for your approval">${esc(r)}</button>`).join('')}</div>` : ''}
      <div class="mt-act">${x.flagged ? '' : `<button type="button" data-wa-own="${i}">Reply…</button>`}<button type="button" data-wa-done="${i}" title="It no longer asks for you, until a new message comes">Done</button></div></li>`;
  const task = (t) => `<li><label class="check"><input type="checkbox" data-wa-item="${t.id}"> <span><b>${esc(t.text)}</b><small>${t.due ? `${esc(tdDue(t.due))} · ` : ''}from ${esc(t.chat)}</small></span></label></li>`;
  const other = (x) => `<li><span><b>${esc(x.name)}</b> ${esc(x.summary || x.preview)}<small>${esc(x.time)}${x.unread > 1 ? ` · ${x.unread} unread` : ''}</small></span></li>`;
  const was = folds(host);
  host.innerHTML = `<section class="mt-sec td-sec td-wa" data-td="whatsapp"><details open><summary><b>WhatsApp</b> <span class="mt-n">${c.needs || 0}</span> <small>your chat list, read without opening chats</small></summary>
    <div class="mt-bar td-wa-bar"><span class="help-note" id="waStatus">${esc(note)}</span>
      <label>Check <select id="waEvery" aria-label="How often to read WhatsApp"><option value="0">only when I ask</option><option value="15">every 15 minutes</option><option value="30">every 30 minutes</option><option value="60">every hour</option></select></label>
      <button type="button" class="secondary" id="waRun">Read WhatsApp now</button><button type="button" class="link-btn" id="waAgain">Sign in again…</button><button type="button" class="link-btn" id="waForget">Forget what was read…</button></div>
    ${b.needs.length ? `<ul class="td-cards">${b.needs.map(card).join('')}</ul>` : `<p class="mt-empty">${b.scanned ? 'No chat is waiting for your answer.' : 'Press <b>Read WhatsApp now</b>.'}</p>`}
    ${(b.queued || []).length ? `<p class="help-note" id="waQueued">${b.queued.length === 1 ? '1 reply' : `${b.queued.length} replies`} to ${esc(b.queued.map(c => c.name).slice(0, 3).join(', '))}${b.queued.length > 3 ? ' and others' : ''} wait${b.queued.length === 1 ? 's' : ''} for your approval. <button type="button" class="link-btn" id="waToActions">Open Actions</button></p>` : ''}
    ${b.tasks.length ? `<h4 class="td-h">To do, from your chats</h4><ul class="mt-list td-items">${b.tasks.map(task).join('')}</ul>` : ''}
    ${b.other.length ? `<details class="td-wa-other"><summary>${plural(b.other.length, 'other unread chat')}, no answer needed</summary><ul class="mt-list">${b.other.map(other).join('')}</ul></details>` : ''}
  </details></section>`;
  refold(host, was);
  $('#waEvery').value = String(b.settings?.every || 0);
  $('#waEvery').onchange = async () => { try { await desktop.wa.settings({ every: Number($('#waEvery').value) }); mailStatus(Number($('#waEvery').value) ? 'WhatsApp is read while Overwatch is open' : 'WhatsApp is read only when you ask', 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); } };
  $('#waRun').onclick = waRun;
  if ($('#waToActions')) $('#waToActions').onclick = () => showPage('actions');
  $('#waAgain').onclick = () => waSignIn().catch(e => toast(mailErr(e)));
  $('#waForget').onclick = waForget;
  const bind = (attr, fn) => host.querySelectorAll(`[${attr}]`).forEach(el => el.onclick = () => fn(el.getAttribute(attr), el));
  bind('data-wa-quick', (v) => { const [i, j] = v.split(':').map(Number); waReply(b.needs[i], b.needs[i].replies[j]); });
  bind('data-wa-own', (i) => waReply(b.needs[Number(i)], ''));
  bind('data-wa-done', async (i) => { try { await desktop.wa.mark({ name: b.needs[Number(i)].name, state: 'done' }); renderWaToday(); } catch (e) { mailStatus(mailErr(e), 'err'); } });
  host.querySelectorAll('[data-wa-item]').forEach(el => el.onchange = async () => { try { await desktop.wa.item({ id: Number(el.dataset.waItem), done: el.checked }); mailStatus(el.checked ? 'Ticked off' : 'Back on the list', 'ok'); setTimeout(renderWaToday, 600); } catch (e) { el.checked = !el.checked; mailStatus(mailErr(e), 'err'); } });
}
// ---------- 4.1: signing in to WhatsApp ----------
// WhatsApp Web on the Browser page with a line saying what to do on the phone. Overwatch looks every two seconds
// whether the sign-in is done, then reads the chat list and shows it in Today. (4.1 beta 5: the setup dialog with its
// switches is gone; how often to read is chosen in Today.)
const waSet = { run: 0 };
// The WhatsApp entry in the menu (4.1 beta 5): signed in, it shows what was read (Mail → Today); not yet, it opens
// WhatsApp Web with the code to scan.
async function openWhatsApp() {
  let linked = false;
  try { linked = !!(await desktop.wa.check()).linked; } catch {}
  if (linked) { briefGo({ page: 'email', tab: 'today', part: 'whatsapp' }); return; }
  waSignIn().catch(e => toast(mailErr(e)));
}
// Sign in: WhatsApp Web on the Browser page with the phone steps above it; when the chat list shows, it is read and
// Today opens. Used by the setup, by Sign in to WhatsApp, and when a read finds this computer signed out.
async function waSignIn() {
  const run = ++waSet.run;
  waToday.error = '';
  const { url } = await desktop.wa.check();
  const same = (u) => { try { return new URL(u).host === new URL(url).host; } catch { return false; } };
  showPage('browser');
  const tab = brState.tabs.find(t => same(t.url));
  if (tab) brSelect(tab.id); else brNewTab(url);
  const say = (text) => { $('#waBarText').textContent = text; $('#waBar').classList.remove('hidden'); brPlaceSoon(); };
  say('Opening WhatsApp Web…');
  const end = Date.now() + 10 * 60e3;
  while (run === waSet.run && Date.now() < end) {
    const { state } = await desktop.wa.check().catch(() => ({ state: 'loading' }));
    if (run !== waSet.run) return;
    if (state === 'ready') {
      say('You are signed in. Reading your chat list…');
      try { await desktop.wa.scan({ wait: false }); } catch (e) { say(mailErr(e)); return; }
      if (run !== waSet.run) return;
      waSetupEnd();
      briefGo({ page: 'email', tab: 'today', part: 'whatsapp' });
      toast('WhatsApp is set up');
      return;
    }
    if (state === 'closed' && !brState.tabs.some(t => !t.url || same(t.url) || t.error)) { waSetupEnd(); toast('The WhatsApp tab was closed. Press WhatsApp in the menu when you are ready.'); return; }
    const failed = brState.tabs.find(t => t.error)?.error;
    say(state === 'signin' ? 'On your phone: WhatsApp → Settings → Linked devices → Link a device. Then point it at the code below.' : state === 'closed' && failed ? `WhatsApp Web did not open: ${failed}` : 'WhatsApp Web is loading…');
    await new Promise(r => setTimeout(r, 2000));
  }
  if (run === waSet.run) say('Still waiting for the sign-in. Press Cancel, and press WhatsApp in the menu when you have your phone.');
}
function waSetupEnd() { waSet.run++; $('#waBar').classList.add('hidden'); brPlaceSoon(); }
// Forget: what was read is removed from this computer. Signing this computer out is done on the phone.
async function waForget() {
  if (!window.confirm('Forget what Overwatch read from WhatsApp? Summaries, to-dos and suggested replies are removed from this computer, and reading by itself stops (Check goes to “only when I ask”). To sign this computer out as well, remove it on your phone under Linked devices.')) return;
  try { await desktop.wa.settings({ every: 0 }); await desktop.wa.forget(); mailStatus('Forgotten', 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); }
  renderWaToday();
}
if (desktop?.wa) {
  $('#waBarCancel').onclick = waSetupEnd;
}
async function waRun() {
  if (waToday.busy) return;
  waToday.busy = true; renderWaToday();
  try {
    const r = await desktop.wa.scan({});
    mailStatus(r.unread ? `${plural(r.unread, 'chat')} with unread messages; ${r.queued ? `${plural(r.queued, 'new message')} read` : 'nothing new'}` : 'No unread WhatsApp messages', 'ok');
  } catch (e) {
    // Signed out (never signed in, or unlinked on the phone): straight to the code, not just an error.
    if (/not signed in to WhatsApp/.test(e.message)) { waToday.busy = false; waToday.error = ''; renderWaToday(); waSignIn().catch(err => toast(mailErr(err))); return; }
    mailStatus(mailErr(e), 'err');
  }
  waToday.busy = false; renderWaToday();
}
// Your reply, checked by you, then into Actions; it is sent only when you approve it there.
async function waReply(chat, text) {
  if (!chat) return;
  // 4.1: when it could not be put in Actions, your text comes back with the reason.
  for (let t = text, hint = 'It waits in Actions for your approval; nothing is sent until then.'; ;) {
    t = await askText(`Reply to ${chat.name}`, t, { hint, placeholder: 'Your reply', ok: 'Put in Actions', max: 1000 });
    if (!t?.trim()) return;
    try { await desktop.wa.reply({ name: chat.name, text: t }); mailStatus(`Your reply to ${chat.name} is waiting in Actions`, 'ok'); renderWaToday(); return; } catch (e) { hint = mailErr(e); mailStatus(hint, 'err'); }
  }
}
desktop?.wa?.onChanged?.(() => { if (mail.tab === 'today' && $('#tdWa')) renderWaToday(); });
