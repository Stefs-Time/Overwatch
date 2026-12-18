// 3.9: the Learning page and the learning cards in the chat (electron/learning.cjs keeps the files).
//   - Lessons: the rules you gave ("no, always…") and the fixes it found (a tool that failed, then what worked).
//     Edit one in place, delete it, or add your own rule.
//   - Skills: tasks done well, saved as SKILL.md. New ones wait for your approval; approved ones are used when a
//     message fits; each shows what it may use and its record (worked / did not). Edit the whole file, switch it off,
//     or delete it (to the Recycle Bin).
//   - Roles: how far the agent has grown into support, developer support and security advisor (skills per role).
//   - In the chat: "Learned: …" with Undo and Edit, and "Save this as a skill?" after a task that went well.
// Loaded before shell.js, which calls renderLearning() when the page opens.
const learnErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const ROLES = { support: ['Support agent', 'Email and tickets'], developer: ['Developer support', 'GitHub, code and tests'], security: ['Security advisor', 'Audits and the report'], general: ['Everyday tasks', 'Everything else'] };

async function renderLearning() {
  const host = $('#learningBody');
  if (!host || !desktop?.learning) return;
  let lessons = [], skills = [];
  try { [lessons, skills] = await Promise.all([desktop.learning.lessons(), desktop.learning.skills()]); } catch (e) { host.innerHTML = `<p class="empty-note">${esc(learnErr(e))}</p>`; return; }
  const rules = lessons.filter(l => l.kind === 'rule'), fixes = lessons.filter(l => l.kind === 'fix');
  const waiting = skills.filter(s => s.status === 'waiting');
  const lessonRow = (l) => `<div class="learn-row" data-lesson="${esc(l.id)}"><input value="${esc(l.text)}" maxlength="240" aria-label="Lesson" data-lesson-text="${esc(l.id)}"><small>${l.used ? `used ${l.used}×` : 'not used yet'}${l.tools.length ? ` · ${esc(l.tools.join(', '))}` : ''}</small><button type="button" class="link-btn danger-link" data-lesson-del="${esc(l.id)}">Delete</button></div>`;
  const record = (s) => s.uses ? `${s.worked} of ${s.uses} worked` : 'not used yet';
  const skillRow = (s) => `<div class="learn-skill${s.status === 'waiting' ? ' waiting' : ''}${s.struggling ? ' struggling' : ''}" data-skill="${esc(s.id)}">
      <div class="learn-skill-head"><strong>${esc(s.name)}</strong><span class="learn-tag ${esc(s.status)}">${s.status === 'waiting' ? 'Waiting for you' : s.status === 'approved' ? (s.struggling ? 'Needs a look' : 'In use') : 'Off'}</span></div>
      <p>${esc(s.description)}</p>
      <ol>${s.steps.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
      <small>May use: ${s.may.length ? esc(s.may.join(', ')) : 'no tools'} · ${esc(ROLES[s.role]?.[0] || 'Everyday tasks')} · ${record(s)}${s.struggling ? ' · it did not work three times in a row, so it is not used until you look at it' : ''}</small>
      <div class="button-row">${s.status === 'waiting' ? `<button type="button" class="primary" data-skill-status="approved">Approve</button>` : s.status === 'approved' ? `<button type="button" class="secondary" data-skill-status="off">Switch off</button>${s.struggling ? '<button type="button" class="secondary" data-skill-status="approved">Use it again</button>' : ''}` : `<button type="button" class="secondary" data-skill-status="approved">Switch on</button>`}<button type="button" class="secondary" data-skill-edit>Edit</button><button type="button" class="link-btn danger-link" data-skill-del>Delete</button></div>
      <div class="learn-edit hidden"><textarea rows="14" spellcheck="false" aria-label="SKILL.md"></textarea><div class="button-row"><button type="button" class="primary" data-skill-save>Save</button><button type="button" class="secondary" data-skill-cancel>Cancel</button></div></div>
    </div>`;
  const roleCounts = Object.keys(ROLES).map(r => ({ r, n: skills.filter(s => s.role === r && s.status === 'approved').length }));
  host.innerHTML = `
    <section class="page-card learn-roles" aria-label="Roles"><h3>What it is growing into</h3><div class="learn-role-grid">${roleCounts.filter(x => x.r !== 'general').map(({ r, n }) => `<div class="learn-role"><strong>${esc(ROLES[r][0])}</strong><small>${esc(ROLES[r][1])}</small><span>${n ? `${n} skill${n === 1 ? '' : 's'}` : 'No skills yet'}</span></div>`).join('')}</div>
      <p class="help-note">Before a task it reads your rules, the lessons for the tools it is given and a skill that fits; afterwards the app checks the skill's steps were done and keeps the record.</p></section>
    <section class="page-card" aria-labelledby="learnSkillsTitle"><h3 id="learnSkillsTitle">Skills${waiting.length ? ` <span class="learn-count">${waiting.length} waiting</span>` : ''}</h3>
      ${skills.length ? skills.map(skillRow).join('') : '<p class="empty-note">No skills yet. After a task that went well, the chat offers “Save this as a skill”. Each new skill waits here for your approval.</p>'}</section>
    <section class="page-card" aria-labelledby="learnRulesTitle"><h3 id="learnRulesTitle">Rules you gave</h3>
      <p class="help-note">Said once in a chat (“no, always…”, “from now on…”), kept for every chat. Edit or delete any of them.</p>
      <div class="learn-list">${rules.length ? rules.map(lessonRow).join('') : '<p class="empty-note">None yet.</p>'}</div>
      <form class="learn-add" id="learnAdd"><input id="learnAddText" maxlength="240" placeholder="Add a rule, e.g. Always give amounts in rand" aria-label="New rule"><button type="submit" class="secondary">Add</button></form></section>
    <section class="page-card" aria-labelledby="learnFixesTitle"><h3 id="learnFixesTitle">Fixes it found</h3>
      <p class="help-note">When a tool went wrong and the next try worked, the app wrote down what worked. They come along when the same tools are used.</p>
      <div class="learn-list">${fixes.length ? fixes.map(lessonRow).join('') : '<p class="empty-note">None yet.</p>'}</div></section>`;
  host.querySelectorAll('[data-lesson-text]').forEach(i => i.onchange = async () => { try { await desktop.learning.updateLesson(i.dataset.lessonText, i.value); toast('Lesson changed'); } catch (e) { toast(learnErr(e)); renderLearning(); } });
  host.querySelectorAll('[data-lesson-del]').forEach(b => b.onclick = async () => { await desktop.learning.removeLesson(b.dataset.lessonDel); toast('Lesson deleted'); renderLearning(); });
  $('#learnAdd').onsubmit = async (e) => { e.preventDefault(); try { await desktop.learning.addLesson($('#learnAddText').value); toast('Rule added'); renderLearning(); } catch (err) { toast(learnErr(err)); } };
  host.querySelectorAll('[data-skill]').forEach(card => {
    const id = card.dataset.skill;
    card.querySelectorAll('[data-skill-status]').forEach(b => b.onclick = async () => { await desktop.learning.skillStatus(id, b.dataset.skillStatus); toast(b.dataset.skillStatus === 'approved' ? 'Skill approved: it is used when a task fits' : 'Skill switched off'); renderLearning(); });
    card.querySelector('[data-skill-edit]').onclick = async () => { const box = card.querySelector('.learn-edit'); box.querySelector('textarea').value = await desktop.learning.skillText(id); box.classList.remove('hidden'); box.querySelector('textarea').focus(); };
    card.querySelector('[data-skill-cancel]').onclick = () => card.querySelector('.learn-edit').classList.add('hidden');
    card.querySelector('[data-skill-save]').onclick = async () => { try { await desktop.learning.saveSkillText(id, card.querySelector('textarea').value); toast('Skill saved'); renderLearning(); } catch (e) { toast(learnErr(e)); } };
    card.querySelector('[data-skill-del]').onclick = async () => { if (!confirm('Delete this skill? Its folder goes to the Recycle Bin.')) return; await desktop.learning.removeSkill(id); toast('Skill deleted'); renderLearning(); };
  });
  if (typeof setNavBadge === 'function') setNavBadge('learning', waiting.length ? String(waiting.length) : '', waiting.length ? `${waiting.length} skill${waiting.length === 1 ? '' : 's'} waiting for your approval` : '');
}
$('#learnOpenFolder')?.addEventListener('click', () => desktop.learning.openFolder());

// In the chat: what was learned (Undo, Edit), and the offer to save a task as a skill.
function learningCard(a) {
  const el = document.createElement('div');
  el.className = 'learn-card';
  if (a.type === 'lesson') {
    el.innerHTML = `<span class="learn-card-icon" aria-hidden="true">${icon('bulb')}</span><div class="learn-card-text"><strong>${a.lessonKind === 'fix' ? 'Learned from this task' : 'Learned'}</strong><span>${esc(a.text)}</span></div><button type="button" class="secondary" data-learn-edit>Edit</button><button type="button" class="link-btn" data-learn-undo>Undo</button>`;
    el.querySelector('[data-learn-undo]').onclick = async () => { await desktop.learning.removeLesson(a.id); el.innerHTML = '<span class="learn-card-text"><span>Not kept: that lesson was removed.</span></span>'; };
    el.querySelector('[data-learn-edit]').onclick = () => showPage('learning');
  } else if (a.type === 'skill-offer') {
    el.innerHTML = `<span class="learn-card-icon" aria-hidden="true">${icon('bulb')}</span><div class="learn-card-text"><strong>Save this as a skill?</strong><span>The steps that worked (${esc((a.tools || []).join(', '))}) become a skill for next time. It waits for your approval on the Learning page.</span></div><button type="button" class="secondary" data-learn-save>Save as a skill</button>`;
    el.querySelector('[data-learn-save]').onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = 'Writing the steps…';
      try { const s = await desktop.learning.draftSkill(a.chatId); learningBadge(); el.innerHTML = `<span class="learn-card-icon" aria-hidden="true">${icon('check')}</span><div class="learn-card-text"><strong>Saved: “${esc(s.name)}”</strong><span>It waits for your approval on the Learning page.</span></div><button type="button" class="secondary" data-learn-open>Review it</button>`; el.querySelector('[data-learn-open]').onclick = () => showPage('learning'); renderLearning(); }
      catch (err) { e.target.disabled = false; e.target.textContent = 'Save as a skill'; toast(learnErr(err)); }
    };
  }
  return el;
}

// 3.12: Learning has no menu entry; a skill waiting for approval puts it back in the menu with a badge. Checked at
// start and whenever a skill is drafted (the page itself refreshes it when open).
async function learningBadge() {
  if (!desktop?.learning || typeof setNavBadge !== 'function') return;
  try { const n = (await desktop.learning.skills()).filter(s => s.status === 'waiting').length; setNavBadge('learning', n ? String(n) : '', n ? `${n} skill${n === 1 ? '' : 's'} waiting for your approval` : ''); } catch {}
}
setTimeout(learningBadge, 1500);
