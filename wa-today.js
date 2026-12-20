// 4.1 (PLAN-5 phase 3): WhatsApp in Mail → Today. What the WhatsApp brain found in your chat list (from its store:
// no model, nothing opened in WhatsApp): chats waiting for your answer with replies ready, to-dos, and the rest of the
// unread chats in a line each. A reply goes to Actions and waits for your approval there.
const waToday = { brief: null, busy: false };

async function renderWaToday() {
  const host = $('#tdWa'); if (!host || !desktop?.wa) return;
  let b;
  try { b = await desktop.wa.brief(); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(mailErr(e))}</p>`; return; }
  waToday.brief = b;
  if (!b.on) {
    host.innerHTML = `<section class="mt-sec td-sec td-wa" data-td="whatsapp"><details open><summary><b>WhatsApp</b></summary>
      <p class="help-note">Overwatch can read your chat list in WhatsApp Web (in the built-in browser, where you sign in yourself): who wrote and their last message. Chats are not opened, so nothing is marked read. Your local model sums up each new message once, and replies wait in Actions for your approval.</p>
      <p><button type="button" class="secondary" id="waSwitch">Switch on Read WhatsApp…</button></p></details></section>`;
    $('#waSwitch').onclick = () => openSettingsTab('actions');
    return;
  }
  const c = b.counts || {};
  const when = b.scanned ? new Date(b.scanned).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  const st = b.status || {};
  const note = waToday.busy ? 'Reading your chat list…' : st.waiting ? `Reading ${plural(st.waiting, 'new message')}…` : st.lastError ? `Last try: ${st.lastError}` : when ? `Chat list read at ${when}.` : 'Not read yet.';
  const card = (x, i) => `<li class="td-card${x.priority >= 3 ? ' urgent' : x.priority === 2 ? ' high' : ''}${x.flagged ? ' flagged' : ''}" data-wa="${i}">
      <div class="td-top">${TD_PRIORITY[x.priority] ? `<span class="td-chip">${TD_PRIORITY[x.priority]}</span>` : ''}<b>${esc(x.name)}</b>${x.group ? '<span class="td-subj">group</span>' : ''}<small>${esc(x.time)}${x.unread > 1 ? ` · ${x.unread} unread` : ''}</small></div>
      <p class="td-sum">${x.summary ? esc(x.summary) : '<i>Not summed up. Read it on your phone.</i>'}</p>
      <p class="td-preview"><small>“${esc(x.preview)}”</small></p>
      ${x.replies.length ? `<div class="td-replies">${x.replies.map((r, j) => `<button type="button" class="td-quick" data-wa-quick="${i}:${j}" title="You can change it; it then waits in Actions for your approval">${esc(r)}</button>`).join('')}</div>` : ''}
      <div class="mt-act">${x.flagged ? '' : `<button type="button" data-wa-own="${i}">Reply…</button>`}<button type="button" data-wa-done="${i}" title="It no longer asks for you, until a new message comes">Done</button></div></li>`;
  const task = (t) => `<li><label class="check"><input type="checkbox" data-wa-item="${t.id}"> <span><b>${esc(t.text)}</b><small>${t.due ? `${esc(tdDue(t.due))} · ` : ''}from ${esc(t.chat)}</small></span></label></li>`;
  const other = (x) => `<li><span><b>${esc(x.name)}</b> ${esc(x.summary || x.preview)}<small>${esc(x.time)}${x.unread > 1 ? ` · ${x.unread} unread` : ''}</small></span></li>`;
  host.innerHTML = `<section class="mt-sec td-sec td-wa" data-td="whatsapp"><details open><summary><b>WhatsApp</b> <span class="mt-n">${c.needs || 0}</span> <small>your chat list, read without opening chats</small></summary>
    <div class="mt-bar td-wa-bar"><span class="help-note" id="waStatus">${esc(note)}</span>
      <label>Check <select id="waEvery" aria-label="How often to read WhatsApp"><option value="0">only when I ask</option><option value="15">every 15 minutes</option><option value="30">every 30 minutes</option><option value="60">every hour</option></select></label>
      <button type="button" class="secondary" id="waRun">Read WhatsApp now</button></div>
    ${b.needs.length ? `<ul class="td-cards">${b.needs.map(card).join('')}</ul>` : `<p class="mt-empty">${b.scanned ? 'No chat is waiting for your answer.' : 'Press <b>Read WhatsApp now</b>. Sign in to WhatsApp Web on the Browser page first, once.'}</p>`}
    ${b.tasks.length ? `<h4 class="td-h">To do, from your chats</h4><ul class="mt-list td-items">${b.tasks.map(task).join('')}</ul>` : ''}
    ${b.other.length ? `<details class="td-wa-other"><summary>${plural(b.other.length, 'other unread chat')}, no answer needed</summary><ul class="mt-list">${b.other.map(other).join('')}</ul></details>` : ''}
  </details></section>`;
  $('#waEvery').value = String(b.settings?.every || 0);
  $('#waEvery').onchange = async () => { try { await desktop.wa.settings({ every: Number($('#waEvery').value) }); mailStatus(Number($('#waEvery').value) ? 'WhatsApp is read while Overwatch is open' : 'WhatsApp is read only when you ask', 'ok'); } catch (e) { mailStatus(mailErr(e), 'err'); } };
  $('#waRun').onclick = waRun;
  const bind = (attr, fn) => host.querySelectorAll(`[${attr}]`).forEach(el => el.onclick = () => fn(el.getAttribute(attr), el));
  bind('data-wa-quick', (v) => { const [i, j] = v.split(':').map(Number); waReply(b.needs[i], b.needs[i].replies[j]); });
  bind('data-wa-own', (i) => waReply(b.needs[Number(i)], ''));
  bind('data-wa-done', async (i) => { try { await desktop.wa.mark({ name: b.needs[Number(i)].name, state: 'done' }); renderWaToday(); } catch (e) { mailStatus(mailErr(e), 'err'); } });
  host.querySelectorAll('[data-wa-item]').forEach(el => el.onchange = async () => { try { await desktop.wa.item({ id: Number(el.dataset.waItem), done: el.checked }); mailStatus('Done', 'ok'); setTimeout(renderWaToday, 600); } catch (e) { mailStatus(mailErr(e), 'err'); } });
}
async function waRun() {
  if (waToday.busy) return;
  waToday.busy = true; renderWaToday();
  try {
    const r = await desktop.wa.scan({});
    mailStatus(r.unread ? `${plural(r.unread, 'chat')} with unread messages; ${r.queued ? `${plural(r.queued, 'new message')} read` : 'nothing new'}` : 'No unread WhatsApp messages', 'ok');
  } catch (e) { mailStatus(mailErr(e), 'err'); }
  waToday.busy = false; renderWaToday();
}
// Your reply, checked by you, then into Actions; it is sent only when you approve it there.
async function waReply(chat, text) {
  if (!chat) return;
  const t = await askText(`Reply to ${chat.name}`, text, { hint: 'It waits in Actions for your approval; nothing is sent until then.', placeholder: 'Your reply', ok: 'Put in Actions', max: 1000 });
  if (!t) return;
  try { await desktop.wa.reply({ name: chat.name, text: t }); mailStatus(`Your reply to ${chat.name} is waiting in Actions`, 'ok'); renderWaToday(); } catch (e) { mailStatus(mailErr(e), 'err'); }
}
desktop?.wa?.onChanged?.(() => { if (mail.tab === 'today' && $('#tdWa')) renderWaToday(); });
