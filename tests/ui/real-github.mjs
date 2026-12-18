// GitHub with a real model (UAT, real local Ollama, test profile; a stand-in GitHub API and a local bare repository,
// so nothing reaches github.com): the model reads a cloned repository, and when asked for a change it starts a work
// branch first and edits nothing it was told not to. The push itself is covered by tests/ui/github.mjs.
// Usage: node tests/ui/real-github.mjs <devtools port> <scratch folder>
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
const [port = '9337', scratch = ''] = process.argv.slice(2);
if (!scratch) { console.log('Give a scratch folder'); process.exit(1); }
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
let seq = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise(r => ws.onopen = r);
const cdp = (method, params = {}) => new Promise(r => { const i = ++seq; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const page = async (fn, ...args) => {
  const res = await cdp('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description || res.result.exceptionDetails.text);
  return res.result?.result?.value;
};
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms, ...args) => { for (let t = 0; t < ms; t += 500) { const v = await page(fn, ...args); if (v) return v; await wait(500); } return null; };
// Any approval that appears is declined (and noted): the test never lets the model change a file.
const declined = [];
const settled = async () => { await until(() => state.busy, 20000); let quiet = 0; for (let t = 0; t < 600000 && quiet < 6; t += 500) { const a = await page(() => !$('#screenActionModal').classList.contains('hidden') && $('#screenActionTitle').textContent); if (a) { declined.push(a); await page(() => { $('#cancelScreenAction').click(); return true; }); } quiet = (await page(() => state.busy)) ? 0 : quiet + 1; await wait(500); } };
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra ? '  (' + String(extra).replace(/\s+/g, ' ').slice(0, 260) + ')' : ''}`); if (!ok) failures++; };
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const askReal = async (text) => {
  const t = Date.now();
  await page((q) => { newChat(); selectModel('auto'); sendMessage(q); return true; }, text);
  await settled();
  const a = await page(() => { const c = activeChat(); const m = c.messages.filter(x => x.role === 'assistant').pop(); return { text: m?.content || '', model: m?.model, activity: (m?.activity || []).join(' | ') }; });
  const rec = (await page(async () => ollamaDesktop.sheriff.report())).recent[0] || {};
  console.log(`      ${a.model} · ${Math.round((Date.now() - t) / 1000)}s · ${a.activity.slice(0, 200)} · ${a.text.replace(/\s+/g, ' ').slice(0, 180)}`);
  return a;
};

const info = await page(async () => ollamaDesktop.appInfo());
if (!/testdata-real/.test(info.dataFolder)) { console.log('WRONG PROFILE'); process.exit(1); }
const root = path.join(scratch, 'real-github'); fs.rmSync(root, { recursive: true, force: true });
const remotes = path.join(root, 'remotes'); fs.mkdirSync(path.join(remotes, 'acme'), { recursive: true });
const seed = path.join(root, 'seed'); fs.mkdirSync(path.join(seed, 'src'), { recursive: true });
git(['init', '-b', 'main'], seed);
fs.writeFileSync(path.join(seed, 'README.md'), '# Shop site\n\nWelcom to the shop. Run `npm start` to serve it.\n');
fs.writeFileSync(path.join(seed, 'src', 'prices.js'), 'export const VAT = 0.15;\nexport function withVat(amount) { return Math.round(amount * (1 + VAT) * 100) / 100; }\n');
git(['add', '.'], seed); git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-m', 'first'], seed);
const bare = path.join(remotes, 'acme', 'shop.git'); git(['clone', '--bare', seed, bare]);
const api = http.createServer((req, res) => { const out = (c, b) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(b)); };
  if (req.headers.authorization !== 'Bearer test_token_real') return out(401, { message: 'Bad credentials' });
  if (req.url === '/user') return out(200, { login: 'acme', id: 42, name: 'Jordan' });
  if (req.url.startsWith('/user/repos')) return out(200, [{ full_name: 'acme/shop', private: true, default_branch: 'main', permissions: { push: true } }]);
  return out(404, { message: 'Not Found' }); });
await new Promise(r => api.listen(0, '127.0.0.1', r));
const clonePath = await page(async (a, g) => { window.confirm = () => true; await ollamaDesktop.actions.allOff(); await ollamaDesktop.setShell({ functions: { github: true, folders: true }, toolOffer: 'rank' }); await ollamaDesktop.github.test({ api: a, git: g }); await ollamaDesktop.github.connect('test_token_real'); return (await ollamaDesktop.github.clone('acme/shop')).path; }, `http://127.0.0.1:${api.address().port}`, remotes);
await page(async () => { await loadModels(); return true; });

let r = await askReal('What VAT rate does @shop use, and in which file?');
check('reads the cloned repository and answers from it (15%, src/prices.js)', /15\s?%|0\.15/.test(r.text) && /prices\.js/.test(r.text), r.activity);
r = await askReal('There is a typo in the README of @shop ("Welcom"). Start a work branch for the fix, but do not edit any file yet.');
const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], clonePath);
check('asked for a change: it starts a work branch ollama-chat/… (not main)', branch.startsWith('ollama-chat/'), `${branch} · ${r.activity}`);
console.log(`      approvals asked and declined by the test: ${declined.length ? declined.join(' | ') : 'none'}`);
check('…and no file is changed (it was told not to edit; any edit it tried was declined)', fs.readFileSync(path.join(clonePath, 'README.md'), 'utf8').includes('Welcom to the shop') && !git(['status', '--porcelain'], clonePath));
check('…and it did not try to edit (it was told not to)', !declined.some(d => /^Edit /.test(d)), declined.join(' | '));
check('…and the answer names the new branch (from the model, or from what the tools did)', /ollama-chat\//.test(r.text), r.text.slice(0, 160));
check('…and main on "GitHub" is untouched (nothing pushed)', !git(['branch', '--list', 'ollama-chat/*'], bare));

await page(async () => { await ollamaDesktop.github.forget('acme/shop').catch(() => {}); await ollamaDesktop.github.disconnect(); await ollamaDesktop.github.test({ api: '', git: '' }); return true; });
api.close();
try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
console.log(failures ? `${failures} FAILED` : 'ALL PASS');
ws.close();
setTimeout(() => process.exit(failures ? 1 : 0), 100);
