// 4.1 (PLAN-5 phase 4): the morning brief on Home. Made from what Overwatch already knows (mail, WhatsApp, follow-ups,
// Actions, business limits), so it shows at once and says the same each time; "Read it to me" uses the local voice.
const homeBrief = { data: null, reading: false };

async function renderHomeBrief() {
  const host = $('#homeBrief'); if (!host || !desktop?.brief) return;
  let b;
  try { b = await desktop.brief.today(); } catch { host.classList.add('hidden'); return; }
  homeBrief.data = b;
  // 4.1: drawn again every minute: not while you are choosing a time, or using a button here from the keyboard.
  if (host.contains(document.activeElement) && host.children.length) return;
  host.classList.remove('hidden');
  const sec = (s, i) => `<li class="hb-sec${s.tone === 'warn' ? ' warn' : ''}"><button type="button" class="hb-go" data-hb="${i}"><b>${esc(s.title)}</b><span>${esc(s.text)}</span>${(s.details || []).length ? `<small>${s.details.map(esc).join(' · ')}</small>` : ''}</button></li>`;
  host.innerHTML = `<h3>Your day <button type="button" class="link-btn" id="hbWeek">Your week</button> <button type="button" class="link-btn" id="hbRead">${homeBrief.reading ? 'Stop reading' : 'Read it to me'}</button></h3>
    <p class="hb-title">${esc(b.title)}</p>${b.sub ? `<small class="hub-sub">${esc(b.sub)}</small>` : ''}
    ${b.sections.length ? `<ul class="hb-list">${b.sections.map(sec).join('')}</ul>` : ''}
    <label class="hb-time">Tell me when it is ready <select id="hbTime" aria-label="When the morning brief notification comes"><option value="">never</option>${['06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00'].map(t => `<option value="${t}">at ${t}</option>`).join('')}</select></label>`;
  const time = $('#hbTime');
  if (b.settings?.time && ![...time.options].some(o => o.value === b.settings.time)) time.insertAdjacentHTML('beforeend', `<option value="${esc(b.settings.time)}">at ${esc(b.settings.time)}</option>`);
  time.value = b.settings?.time || '';
  time.onchange = async () => { try { await desktop.brief.settings({ time: time.value }); time.blur(); toast(time.value ? `A notification at ${time.value} each day when the brief is ready` : 'No morning notification', 'ok'); } catch (e) { toast(e.message, 'err'); } };
  $('#hbRead').onclick = () => {
    if (homeBrief.reading) { VoiceEngine.stopReading(); homeBrief.reading = false; $('#hbRead').textContent = 'Read it to me'; return; }
    homeBrief.reading = true; $('#hbRead').textContent = 'Stop reading';
    VoiceEngine.readAloud(b.spoken, () => { homeBrief.reading = false; if ($('#hbRead')) $('#hbRead').textContent = 'Read it to me'; });
  };
  host.querySelectorAll('[data-hb]').forEach(el => el.onclick = () => briefGo(b.sections[Number(el.dataset.hb)].go));
  $('#hbWeek').onclick = () => openWeek().catch(e => toast(cleanError(e), 'err'));
}
// 4.1 beta 3: Your week. The last seven days and the next seven, from what Overwatch already knows.
const homeWeek = { data: null, reading: false };
async function openWeek() {
  const w = homeWeek.data = await desktop.brief.week();
  $('#weekSub').textContent = `${w.from} to ${w.to}${w.sub ? ` · ${w.sub}` : ''}`;
  $('#weekBody').innerHTML = w.sections.length ? `<ul class="hb-list">${w.sections.map((s, i) => `<li class="hb-sec${s.tone === 'warn' ? ' warn' : ''}"><button type="button" class="hb-go" data-wk="${i}"><b>${esc(s.title)}</b><span>${esc(s.text)}</span></button></li>`).join('')}</ul>` : '<p class="empty-note">Nothing to report yet. As Overwatch reads your mail, chats and documents, and you tick things off, this fills in.</p>';
  $('#weekBody').querySelectorAll('[data-wk]').forEach(el => el.onclick = () => { closeModal($('#weekModal')); briefGo(w.sections[Number(el.dataset.wk)].go); });
  $('#weekWhen').value = w.settings?.week || '';
  openModal('#weekModal');
}
if (desktop?.brief) {
  $('#weekWhen').onchange = async () => { try { await desktop.brief.settings({ week: $('#weekWhen').value }); toast($('#weekWhen').value ? 'You will get a notification about your week' : 'No weekly notification', 'ok'); } catch (e) { toast(cleanError(e), 'err'); } };
  $('#weekRead').onclick = () => {
    if (homeWeek.reading) { VoiceEngine.stopReading(); homeWeek.reading = false; $('#weekRead').textContent = 'Read it to me'; return; }
    if (!homeWeek.data) return;
    homeWeek.reading = true; $('#weekRead').textContent = 'Stop reading';
    VoiceEngine.readAloud(homeWeek.data.spoken, () => { homeWeek.reading = false; $('#weekRead').textContent = 'Read it to me'; });
  };
}
function briefGo(go) {
  if (go?.system) { showPage('home'); openSystem(go.system); return; }
  if (!go?.page) return;
  if (go.page === 'email') { mail.nextTab = go.tab || ''; showPage('email'); if (go.part === 'whatsapp') setTimeout(() => $('#tdWa')?.scrollIntoView({ block: 'start' }), 500); if (go.part === 'social') setTimeout(() => $('#tdSocial')?.scrollIntoView({ block: 'start' }), 500); return; }
  showPage(go.page);
}
