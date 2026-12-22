// 5.0 (PLAN-6 phase 0): the IPC channels as a whole. Handlers are moving out of main.cjs into the module each belongs
// to (registerIpc), so this checks what a move can break: a channel the page calls that nothing answers, a channel
// answered twice, and that a moved group really registers and answers.
// Run with: node tests/engine/ipc.cjs
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = path.join(__dirname, '..', '..', 'electron');

let failed = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };

(async () => {
  const handled = new Map();   // channel -> files
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.cjs'))) {
    for (const m of fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/ipcMain\.handle\('([^']+)'/g)) handled.set(m[1], [...(handled.get(m[1]) || []), f]);
  }
  const called = new Set([...fs.readFileSync(path.join(dir, 'preload.cjs'), 'utf8').matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map(m => m[1]));
  const unanswered = [...called].filter(c => !handled.has(c));
  const twice = [...handled].filter(([, files]) => files.length > 1).map(([c, files]) => `${c} (${files.join(', ')})`);
  const unreachable = [...handled.keys()].filter(c => !called.has(c));
  check('every channel the page can call has a handler', unanswered.length === 0, unanswered.join(', '));
  check('no channel is handled twice', twice.length === 0, twice.join('; '));
  check('every handler can be reached from the page', unreachable.length === 0, unreachable.join(', '));

  // The groups moved so far register their own channels on the ipcMain they are given.
  const fake = () => { const map = new Map(); return { map, handle: (c, fn) => { if (map.has(c)) throw new Error(`${c} twice`); map.set(c, fn); } }; };
  const moved = { memory: 8, learning: 11, faces: 14, voice: 6 };
  for (const [name, n] of Object.entries(moved)) {
    const ipc = fake();
    let err = '';
    try { require(path.join(dir, `${name}.cjs`)).registerIpc(ipc, {}); } catch (e) { err = e.message; }
    const own = [...ipc.map.keys()].filter(c => c.startsWith(`${name}:`)).length;
    check(`${name}: registers its ${n} channels and no others`, !err && own === n && ipc.map.size === n, err || `${ipc.map.size} registered`);
    const inMain = (fs.readFileSync(path.join(dir, 'main.cjs'), 'utf8').match(new RegExp(`ipcMain\\.handle\\('${name}:`, 'g')) || []).length;
    check(`${name}: none of them is left in main.cjs`, inMain === 0, `${inMain} left`);
  }

  // One moved group end to end: a fact saved and listed through its channels, and what main passes in is used.
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'testdata-ipc-'));
  const memory = require(path.join(dir, 'memory.cjs'));
  await memory.init(dataDir);
  const ipc = fake(); let opened = '', on = true;
  memory.registerIpc(ipc, { openPath: (p) => { opened = p; }, memoryOn: () => on });
  await ipc.map.get('memory:add')({}, 'I live in Cape Town');
  const facts = await ipc.map.get('memory:list')({});
  check('memory:add and memory:list work through the moved handlers', facts.length === 1 && facts[0].text === 'I live in Cape Town');
  await ipc.map.get('memory:open-folder')({});
  check('memory:open-folder opens the folder main gave it a way to open', opened === memory.folder(), opened);
  const offered = await ipc.map.get('memory:propose')({}, 'Remember that I drink rooibos tea');
  on = false;
  const none = await ipc.map.get('memory:propose')({}, 'Remember that I drink rooibos tea');
  check('memory:propose follows the setting main passes in', !!offered && none === null, JSON.stringify(offered));
  fs.rmSync(dataDir, { recursive: true, force: true });

  console.log(failed ? `${failed} FAILED` : 'ALL PASS');
  process.exit(failed ? 1 : 0);
})();
