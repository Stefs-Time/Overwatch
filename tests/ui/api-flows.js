// Drives the flow editor and the explorer. Run against a test profile (see tests/README.md), with the stand-in API
// running beside it: node tests/api-stand-in.cjs (port 11630). Nothing reaches the internet.
(async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async (fn, ms = 30000) => { for (let t = 0; t < ms && !fn(); t += 250) await wait(250); return fn(); };
  if (!/testdata/.test((await ollamaDesktop.appInfo()).dataFolder)) return 'WRONG PROFILE';
  
  const results = [];
  const check = (label, ok, extra = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`);
  newChat(); await wait(200);
  openModal('#dataModal'); showApiForm(); await wait(200);
  $('#apiBase').value = 'http://127.0.0.1:11630'; $('#apiName').value = 'Flows test ' + Date.now() % 10000;
  $('#apiAuth').value = 'none'; updateAuthFields();
  $('#apiDocs').value = 'GET /users - List users\nGET /users/{userId}/posts - Posts by user\nGET /posts - All posts\nGET /posts/{id}/comments - Comments on post';
  await buildAllEndpoints();
  await until(() => $('#flowSuggest').textContent.includes('→'), 5000);
  const chips = [...document.querySelectorAll('#flowSuggest [data-suggest]')].map(b => b.textContent);
  check('suggested flows from the endpoint paths', chips.includes('List users → Posts by user') && chips.includes('All posts → Comments on post'), chips.join(' | '));
  [...document.querySelectorAll('#flowSuggest [data-suggest]')].find(b => b.textContent === 'List users → Posts by user').click();
  await wait(200);
  const v = document.querySelector('#flowSteps [data-step="1"] [data-v="userId"]')?.value;
  const each = document.querySelector('#flowSteps [data-step="1"] [data-f="forEach"]')?.value;
  check('suggestion prefilled step 2: userId = {{1.id}}, for each record of step 1', v === '{{1.id}}' && each === '1', `${v} / ${each}`);
  document.querySelector('#flowSteps [data-step="1"] [data-f="limit"]').value = 3;
  document.querySelector('#flowSteps [data-step="1"] [data-f="limit"]').dispatchEvent(new Event('change'));
  // add step 3: comments for each post
  $('#flowAddStep').click(); await wait(100);
  const s3 = document.querySelector('#flowSteps [data-step="2"]');
  const sel = s3.querySelector('[data-f="endpoint"]'); sel.value = 'Comments on post'; sel.dispatchEvent(new Event('change')); await wait(100);
  const pick = document.querySelector('#flowSteps [data-step="2"] [data-pick="id"]'); pick.value = '{{2.id}}'; pick.dispatchEvent(new Event('change')); await wait(100);
  check('picking a field from step 2 sets {{2.id}} and for-each step 2', document.querySelector('#flowSteps [data-step="2"] [data-v="id"]').value === '{{2.id}}' && document.querySelector('#flowSteps [data-step="2"] [data-f="forEach"]').value === '2');
  const lim3 = document.querySelector('#flowSteps [data-step="2"] [data-f="limit"]'); lim3.value = 4; lim3.dispatchEvent(new Event('change'));
  $('#flowName').value = 'Users, posts, comments';
  $('#flowTest').click();
  await until(() => /calls? ·/.test($('#flowStatus').textContent), 40000);
  const rows = [...document.querySelectorAll('#flowResult .load-row')].map(r => r.querySelector('small').textContent);
  check('test run: 1 + 3 + 4 calls → 10 users, 30 posts, 20 comments', /1 call · 10 records/.test(rows[0]) && /3 calls · 30 records/.test(rows[1]) && /4 calls · 20 records/.test(rows[2]), `${$('#flowStatus').textContent} | ${rows.join(' | ')}`);
  const opts = [...document.querySelectorAll('#flowSteps [data-step="2"] [data-pick="id"] option')].map(o => o.textContent);
  check('field pickers now list the real fields (e.g. title, userId)', opts.includes('title') && opts.includes('userId'), opts.slice(0, 12).join(','));
  $('#flowSave').click(); await wait(200);
  check('flow listed after saving', $('#flowList').textContent.includes('Users, posts, comments'));
  $('#apiForm').requestSubmit();
  await until(() => dataState.sources.some(s => s.name === $('#apiName').value && s.flows?.length), 10000);
  const src = dataState.sources.find(s => s.flows?.some(f => f.name === 'Users, posts, comments'));
  check('connection saved with its flow', !!src, src ? `${src.name}: ${src.flows.length} flow` : '');
  closeModal($('#dataModal'));
  await openExplorer(src.id); await wait(800);
  const flowBtn = document.querySelector('#xpList [data-flow]');
  check('explorer lists the flow above the endpoints', !!flowBtn && document.querySelector('#xpList .xp-head')?.textContent === 'Flows');
  flowBtn.click(); await wait(100);
  $('#xpRunFlow').click();
  await until(() => document.querySelector('#xpFlowResult .load-row'), 40000);
  const loaded = [...document.querySelectorAll('#xpFlowResult .load-row')].map(r => r.textContent.trim());
  check('run into chat: three tables', loaded.length === 3 && loaded.every(t => /→ table/.test(t)), loaded.join(' | '));
  window.__flowShot = true;
  return JSON.stringify(results, null, 1);
})()
