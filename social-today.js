// 5.0: Instagram and Facebook in Mail → Today, through Meta's own connection (electron/meta.cjs). Not connected yet:
// what it does and a Connect button for each, which opens the steps and the place to paste the access token.
// Connected: who is waiting for your answer, with replies ready, read from the store (no model). A reply goes to
// Actions and waits for your approval there. The same steps, with more detail, are in docs/META-SETUP.md.
const socialToday = { brief: null, busy: false, channel: 'instagram' };
// The names of Meta's menus are as its documentation gave them in December 2026; Meta renames them now and then.
const SOCIAL_STEPS = {
  instagram: {
    title: 'Connect Instagram',
    steps: [
      'On your phone, in Instagram: <b>Settings → Account type and tools → Switch to professional account</b>. Choose <b>Creator</b> or <b>Business</b>; it is free and you can switch back. The account must be public.',
      'On a computer, go to <b>developers.facebook.com</b>, sign in with your Facebook login and press <b>Get started</b> to make a developer account.',
      'Press <b>My Apps → Create app</b>. Choose the use case with <b>Instagram</b> (messaging), app type <b>Business</b>, and give it any name, for example “Overwatch”.',
      'In the app, open <b>Instagram → API setup with Instagram business login</b>. Under “Generate access tokens” press <b>Add account</b> and sign in to your Instagram account. Allow everything it asks, including messages.',
      'Press <b>Generate token</b> next to your account, sign in once more, and <b>copy</b> the token.',
      'On your phone, in Instagram: <b>Settings → Messages and story replies → Message controls → Connected tools → Allow access to messages</b>.',
      'Paste the token below and press <b>Check and connect</b>.'
    ],
    note: 'The token lasts 60 days. Overwatch renews it by itself while you keep using it.'
  },
  facebook: {
    title: 'Connect a Facebook Page',
    steps: [
      'You need a <b>Facebook Page</b> (for the business). Meta does not let any program read the messages of a personal profile.',
      'On a computer, go to <b>developers.facebook.com</b>, sign in and make a developer account, then <b>My Apps → Create app</b> (type <b>Business</b>). If you made one for Instagram, use the same app.',
      'In the app, add <b>Messenger</b>. Open <b>Messenger → Messenger API settings</b>.',
      'Under “Access tokens” press <b>Add or remove Pages</b>, choose your Page and allow everything it asks.',
      'Press <b>Generate token</b> next to the Page and <b>copy</b> the token. This is a <b>Page</b> token; your own user token will not work.',
      'Paste the token below and press <b>Check and connect</b>.'
    ],
    note: 'Until Meta has reviewed your app (“Advanced Access”), it may only see conversations with people who have a role on the app or the Page. The guide (docs/META-SETUP.md, “Real customers”) says how to ask for the review.'
  }
};
const socialErr = (e) => mailErr(e);

async function renderSocialToday() {
  const host = $('#tdSocial'); if (!host || !desktop?.meta) return;
  let b;
  try { b = await desktop.meta.brief(); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(socialErr(e))}</p>`; return; }
  socialToday.brief = b;
  const has = (ch) => b.accounts.some(a => a.channel === ch);
  const connectBtns = `${has('instagram') ? '' : '<button type="button" data-social-connect="instagram">Connect Instagram…</button>'}${has('facebook') ? '' : '<button type="button" data-social-connect="facebook">Connect a Facebook Page…</button>'}`;
  if (!b.accounts.length) {
    host.innerHTML = `<section class="mt-sec td-sec td-wa td-social" data-td="social"><details open><summary><b>Instagram and Facebook</b> <small>not connected yet</small></summary>
      <div class="wa-signin"><p><b>See who is waiting for your answer on Instagram and on your Facebook Page.</b> Overwatch uses Meta’s own connection for businesses and creators: you make an access token at Meta once and paste it here. It never asks for your password, and it does not work with a personal Facebook profile.</p>
      <p class="td-social-btns">${connectBtns}</p></div></details></section>`;
  } else {
    const c = b.counts || {};
    const when = b.lastRead ? tdAt(b.lastRead) : '';
    const note = socialToday.busy || b.reading ? 'Reading your conversations…' : b.waiting ? `Reading ${plural(b.waiting, 'new message')}…` : b.lastError ? b.lastError : when ? `Read ${when}.` : 'Not read yet.';
    const acct = (a) => `<span class="td-social-acct${a.lastError ? ' warn' : ''}"><b>${esc(a.label)}</b> ${esc(a.name)}${a.daysLeft !== null && a.daysLeft <= 7 ? ` <small>token ends in ${a.daysLeft <= 0 ? 'less than a day' : plural(a.daysLeft, 'day')}</small>` : ''} <button type="button" class="link-btn" data-social-off="${esc(a.id)}">Disconnect…</button></span>`;
    const card = (x, i) => `<li class="td-card${x.priority >= 3 ? ' urgent' : x.priority === 2 ? ' high' : ''}${x.flagged ? ' flagged' : ''}" data-social="${i}">
      <div class="td-top">${TD_PRIORITY[x.priority] ? `<span class="td-chip">${TD_PRIORITY[x.priority]}</span>` : ''}<span class="td-chip td-social-ch">${esc(x.label)}</span><b>${esc(x.who)}</b><small>${esc(new Date(x.lastAt).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</small></div>
      <p class="td-sum">${x.summary ? esc(x.summary) : '<i>Not summed up. Read it below.</i>'}</p>
      <p class="td-preview"><small>“${esc(x.text)}”</small></p>
      ${x.canReply && x.replies.length ? `<div class="td-replies">${x.replies.map((r, j) => `<button type="button" class="td-quick" data-social-quick="${i}:${j}" title="You can change it; it then waits in Actions for your approval">${esc(r)}</button>`).join('')}</div>` : ''}
      ${x.canReply ? '' : `<p class="help-note td-social-late">More than 24 hours have passed, and Meta then lets only the ${esc(x.label)} app answer. Reply there, then press Done.</p>`}
      <div class="mt-act">${x.canReply && !x.flagged ? `<button type="button" data-social-own="${i}">Reply…</button><small class="td-social-left">${x.hoursLeft <= 6 ? `${plural(x.hoursLeft, 'hour')} left to reply here` : ''}</small>` : ''}<button type="button" data-social-done="${i}" title="It no longer asks for you, until a new message comes">Done</button></div></li>`;
    const other = (x) => `<li><span><b>${esc(x.who)}</b> <small>${esc(x.label)}</small> ${esc(x.summary || x.text)}</span></li>`;
    const was = folds(host);
    host.innerHTML = `<section class="mt-sec td-sec td-wa td-social" data-td="social"><details open><summary><b>Instagram and Facebook</b> <span class="mt-n">${c.needs || 0}</span> <small>through Meta’s own connection</small></summary>
      <div class="mt-bar td-wa-bar"><span class="help-note" id="socialStatus">${esc(note)}</span>
        <label>Check <select id="socialEvery" aria-label="How often to read Instagram and Facebook"><option value="0">only when I ask</option><option value="15">every 15 minutes</option><option value="30">every 30 minutes</option><option value="60">every hour</option></select></label>
        <button type="button" class="secondary" id="socialRun">Read now</button>${connectBtns}</div>
      <p class="td-social-accts">${b.accounts.map(acct).join('')}</p>
      ${b.needs.length ? `<ul class="td-cards">${b.needs.map(card).join('')}</ul>` : `<p class="mt-empty">${b.lastRead ? 'Nobody is waiting for your answer.' : 'Press <b>Read now</b>.'}</p>`}
      ${(b.queued || []).length ? `<p class="help-note" id="socialQueued">${b.queued.length === 1 ? '1 reply' : `${b.queued.length} replies`} to ${esc(b.queued.map(x => x.who).slice(0, 3).join(', '))}${b.queued.length > 3 ? ' and others' : ''} wait${b.queued.length === 1 ? 's' : ''} for your approval. <button type="button" class="link-btn" id="socialToActions">Open Actions</button></p>` : ''}
      ${b.other.length ? `<details class="td-wa-other"><summary>${plural(b.other.length, 'other conversation')}, no answer needed</summary><ul class="mt-list">${b.other.map(other).join('')}</ul></details>` : ''}
    </details></section>`;
    refold(host, was);
    $('#socialEvery').value = String(b.every || 0);
    $('#socialEvery').onchange = async () => { try { await desktop.meta.settings({ every: Number($('#socialEvery').value) }); mailStatus(Number($('#socialEvery').value) ? 'Instagram and Facebook are read while Overwatch is open' : 'Instagram and Facebook are read only when you ask', 'ok'); } catch (e) { mailStatus(socialErr(e), 'err'); } };
    $('#socialRun').onclick = socialRun;
    if ($('#socialToActions')) $('#socialToActions').onclick = () => showPage('actions');
    const bind = (attr, fn) => host.querySelectorAll(`[${attr}]`).forEach(el => el.onclick = () => fn(el.getAttribute(attr)));
    bind('data-social-quick', (val) => { const [i, j] = val.split(':').map(Number); socialReply(b.needs[i], b.needs[i].replies[j]); });
    bind('data-social-own', (i) => socialReply(b.needs[Number(i)], ''));
    bind('data-social-done', async (i) => { try { await desktop.meta.mark({ key: b.needs[Number(i)].key, state: 'done' }); renderSocialToday(); } catch (e) { mailStatus(socialErr(e), 'err'); } });
    bind('data-social-off', async (id) => {
      const a = b.accounts.find(x => x.id === id);
      if (!window.confirm(`Disconnect ${a.label} (${a.name})? The access token and everything Overwatch read from it are removed from this computer. The token itself stays valid at Meta until it ends; you can delete the app or the token there.`)) return;
      try { await desktop.meta.disconnect(id); mailStatus(`${a.label} disconnected`, 'ok'); } catch (e) { mailStatus(socialErr(e), 'err'); }
      renderSocialToday();
    });
  }
  host.querySelectorAll('[data-social-connect]').forEach(el => el.onclick = () => openSocialConnect(el.dataset.socialConnect));
}
async function socialRun() {
  if (socialToday.busy) return;
  socialToday.busy = true; renderSocialToday();
  try {
    const r = await desktop.meta.read({});
    mailStatus(r.errors?.length ? r.errors.join(' ') : r.fresh ? `${plural(r.fresh, 'new message')} read` : 'Nothing new on Instagram or Facebook', r.errors?.length ? 'err' : 'ok');
  } catch (e) { mailStatus(socialErr(e), 'err'); }
  socialToday.busy = false; renderSocialToday();
}
// Your reply, checked by you, then into Actions; it is sent only when you approve it there.
async function socialReply(x, text) {
  if (!x) return;
  // 4.1: when it could not be put in Actions, your text comes back with the reason.
  for (let t = text, hint = 'It waits in Actions for your approval; nothing is sent until then. Meta allows a reply for 24 hours after their message.'; ;) {
    t = await askText(`Reply to ${x.who} on ${x.label}`, t, { hint, placeholder: 'Your reply', ok: 'Put in Actions', max: 1000 });
    if (!t?.trim()) return;
    try { await desktop.meta.reply({ key: x.key, text: t }); mailStatus(`Your reply to ${x.who} is waiting in Actions`, 'ok'); renderSocialToday(); return; } catch (e) { hint = socialErr(e); mailStatus(hint, 'err'); }
  }
}
// The steps for one channel, and the place to paste the token. The token field is emptied whenever the dialog opens or closes.
function openSocialConnect(channel) {
  const s = SOCIAL_STEPS[channel]; if (!s) return;
  socialToday.channel = channel;
  $('#metaTitle').textContent = s.title;
  $('#metaSteps').innerHTML = `${s.steps.map(x => `<li>${x}</li>`).join('')}`;
  $('#metaTokenNote').textContent = `The token is checked with Meta, then stored encrypted by Windows on this computer. It is never shown again and never given to a model. ${s.note}`;
  $('#metaPageField').classList.toggle('hidden', channel !== 'facebook');
  $('#metaToken').value = ''; $('#metaPageId').value = '';
  $('#metaError').classList.add('hidden');
  openModal('#metaModal');
  setTimeout(() => $('#metaToken').focus(), 50);
}
if (desktop?.meta) {
  $('#metaForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#metaConnect'), err = $('#metaError');
    btn.disabled = true; btn.textContent = 'Checking with Meta…'; err.classList.add('hidden');
    try {
      const a = await desktop.meta.connect({ channel: socialToday.channel, token: $('#metaToken').value, pageId: $('#metaPageId').value });
      $('#metaToken').value = '';
      closeModal($('#metaModal'));
      toast(`${a.label} connected: ${a.name}`);
      await renderSocialToday();
      socialRun();
    } catch (ex) { err.textContent = socialErr(ex); err.classList.remove('hidden'); }
    btn.disabled = false; btn.textContent = 'Check and connect';
  });
  // However the dialog closes (Cancel, Esc, the ×, a click outside), no token is left behind in the field.
  new MutationObserver(() => { if ($('#metaModal').classList.contains('hidden')) $('#metaToken').value = ''; }).observe($('#metaModal'), { attributes: true, attributeFilter: ['class'] });
  desktop.meta.onChanged(() => { if (mail.tab === 'today' && $('#tdSocial')) renderSocialToday(); });
}
