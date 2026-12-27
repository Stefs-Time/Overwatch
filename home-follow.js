// 5.0: Follow up, on Home. One list of who is waiting on you and who you are waiting on, across mail and WhatsApp
// (and any channel added later: the rows come ready-made from electron/follow-up.cjs). Read from the stores, so it
// shows at once. A row opens the place where you deal with it; nothing is sent from here.
const homeFollow = { data: null, channel: '', all: false, run: 0 };
const HF_SHOWN = 8;

async function renderHomeFollow() {
  const host = $('#homeFollow'); if (!host || !desktop?.follow) return;
  const run = ++homeFollow.run;
  let d;
  try { d = await desktop.follow.list(); } catch (e) { if (run === homeFollow.run) host.innerHTML = `<h3 id="hfTitle">Follow up</h3><p class="needs-none">${esc(cleanError(e))}</p>`; return; }
  if (run !== homeFollow.run) return;
  homeFollow.data = d;
  if (homeFollow.channel && !d.channels.some(c => c.id === homeFollow.channel && c.n)) homeFollow.channel = '';
  const rows = d.rows.filter(r => !homeFollow.channel || r.channel === homeFollow.channel);
  const shown = homeFollow.all ? rows : rows.slice(0, HF_SHOWN);
  const c = d.counts;
  const sub = c.all ? [c.answer ? `${c.answer} waiting for your answer` : '', c.approve ? `${c.approve} waiting for your approval` : '', c.chase ? `${c.chase} with no answer yet` : ''].filter(Boolean).join(' · ') : '';
  const chip = (id, label, n) => `<button type="button" class="hf-chip${homeFollow.channel === id ? ' on' : ''}" data-hf-channel="${id}" aria-pressed="${homeFollow.channel === id}">${esc(label)} <b>${n}</b></button>`;
  const row = (r) => `<li class="hf-row${r.priority >= 3 ? ' urgent' : ''}${r.failed ? ' failed' : ''}"><button type="button" class="hf-go" data-hf="${esc(r.id)}">
      <span class="hf-top"><span class="hf-ch hf-${r.channel}">${esc(r.channelLabel)}</span><b>${esc(r.who)}</b><small>${esc(r.waited)}</small></span>
      ${r.account ? `<small class="hf-acct">${esc(r.account)} · ${r.accountType === 'business' ? 'business account' : 'personal account'}</small>` : ''}
      <span class="hf-text">${esc(r.text || r.subject)}</span>
      <small class="hf-kind">${r.priority >= 3 && !r.failed ? 'Urgent · ' : ''}${esc(r.kindLabel)}</small></button></li>`;
  host.innerHTML = `<h3 id="hfTitle">Follow up${c.all ? ` <span class="hf-n">${c.all}</span>` : ''}</h3>
    ${sub ? `<small class="hub-sub">${esc(sub)}</small>` : ''}
    ${c.all ? `<div class="hf-chips" role="group" aria-label="Show">${chip('', 'All', c.all)}${d.channels.filter(x => x.n).map(x => chip(x.id, x.label, x.n)).join('')}</div>
      <ul class="hf-list">${shown.map(row).join('')}</ul>
      ${rows.length > HF_SHOWN ? `<button type="button" class="link-btn" id="hfMore">${homeFollow.all ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}`
    : `<p class="needs-none">${icon('check')}Nobody is waiting on you, and nothing you sent is overdue for an answer.</p>`}`;
  host.querySelectorAll('[data-hf-channel]').forEach(b => b.onclick = () => { homeFollow.channel = b.dataset.hfChannel; homeFollow.all = false; renderHomeFollow(); });
  host.querySelectorAll('[data-hf]').forEach(b => b.onclick = () => { const r = d.rows.find(x => x.id === b.dataset.hf); if (r) briefGo(r.go); });
  if ($('#hfMore')) $('#hfMore').onclick = () => { homeFollow.all = !homeFollow.all; renderHomeFollow(); };
}
// The list follows what changes behind it: a chat read, a reply approved or rejected.
if (desktop?.follow) {
  const again = () => { if (shell.page === 'home') renderHomeFollow(); };
  desktop.wa?.onChanged?.(again);
  desktop.queue?.onChanged?.(again);
  desktop.meta?.onChanged?.(again);
}
