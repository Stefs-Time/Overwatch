// Security audits of your own repositories (3.6, defensive). Checks a clone on this computer for:
//   - secrets: API keys, tokens, private keys, passwords and connection strings, in the files and in the whole git
//     history (a key removed later is still in every copy of the history), plus strings too random to be ordinary
//     code where a secret is expected;
//   - code weaknesses: injection, unsafe deserialisation, disabled certificate checks, debug left on, and the like;
//   - repository hygiene: secret files committed, .gitignore gaps, branch protection on the default branch;
//   - dependencies: known-vulnerable packages, looked up in the public OSV database (osv.dev). This is the only
//     outward lookup; it is off until you switch it on, and it sends only package names and versions.
// Nothing is changed by an audit. Each finding has a severity, where it is, why it matters, how to fix it and the
// effort; secrets get a clean-up plan (revoke at the provider first, then remove, then decide about history).
// Found secrets are never shown in full anywhere (start and end only), and never given to a model.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const safe = require('./safe-file.cjs');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

let deps = {};
function init(options) { deps = options; }
const auditsDir = () => path.join(deps.dataDir, 'audits');

// ---------- rules ----------
// Secret rules follow the shape of well-known open-source secret scanners (provider prefixes and fixed formats).
const SECRET_RULES = [
  { id: 'aws-access-key', name: 'AWS access key ID', re: /\b(AKIA|ASIA)[0-9A-Z]{16}\b/, provider: 'AWS', where: 'AWS console → IAM → Users → Security credentials → deactivate and delete the key', severity: 'critical' },
  { id: 'github-token', name: 'GitHub token', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{60,}\b/, provider: 'GitHub', where: 'github.com → Settings → Developer settings → Personal access tokens → revoke it', severity: 'critical' },
  { id: 'gitlab-token', name: 'GitLab token', re: /\bglpat-[A-Za-z0-9_-]{20}\b/, provider: 'GitLab', where: 'GitLab → Preferences → Access tokens → revoke', severity: 'critical' },
  { id: 'slack-token', name: 'Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/, provider: 'Slack', where: 'api.slack.com → your app → OAuth & Permissions → revoke tokens', severity: 'high' },
  { id: 'slack-webhook', name: 'Slack webhook', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/, provider: 'Slack', where: 'api.slack.com → your app → Incoming Webhooks → remove it', severity: 'medium' },
  { id: 'stripe-key', name: 'Stripe secret key', re: /\b[rs]k_live_[0-9A-Za-z]{20,}\b/, provider: 'Stripe', where: 'dashboard.stripe.com → Developers → API keys → roll the key', severity: 'critical' },
  { id: 'google-api-key', name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/, provider: 'Google Cloud', where: 'console.cloud.google.com → APIs & Services → Credentials → delete or restrict the key', severity: 'high' },
  { id: 'openai-key', name: 'OpenAI API key', re: /\bsk-(proj-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}\b|\bsk-proj-[A-Za-z0-9_-]{40,}\b/, provider: 'OpenAI', where: 'platform.openai.com → API keys → revoke', severity: 'critical' },
  { id: 'anthropic-key', name: 'Anthropic API key', re: /\bsk-ant-(api|admin)\d{2}-[A-Za-z0-9_-]{60,}\b/, provider: 'Anthropic', where: 'console.anthropic.com → API keys → disable and delete', severity: 'critical' },
  { id: 'sendgrid-key', name: 'SendGrid API key', re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/, provider: 'SendGrid', where: 'app.sendgrid.com → Settings → API Keys → delete', severity: 'high' },
  { id: 'twilio-key', name: 'Twilio API key', re: /\bSK[0-9a-f]{32}\b/, provider: 'Twilio', where: 'console.twilio.com → API keys → delete', severity: 'high' },
  { id: 'npm-token', name: 'npm token', re: /\bnpm_[A-Za-z0-9]{36}\b/, provider: 'npm', where: 'npmjs.com → Access Tokens → delete', severity: 'high' },
  { id: 'azure-storage', name: 'Azure storage key', re: /AccountKey=[A-Za-z0-9+/]{80,}={0,2}/, provider: 'Azure', where: 'Azure portal → Storage account → Access keys → rotate', severity: 'critical' },
  { id: 'private-key', name: 'Private key', re: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY( BLOCK)?-----/, provider: 'the service or server that trusts this key', where: 'Replace the key pair and remove the old public key wherever it is trusted (servers, deploy keys, certificates)', severity: 'critical' },
  { id: 'connection-string', name: 'Database connection string with a password', re: /\b(mongodb(\+srv)?|postgres(ql)?|mysql|mariadb|redis|amqps?|mssql):\/\/[^\s:@/'"]+:[^\s@/'"]{3,}@[^\s'"]+/i, provider: 'the database server', where: 'Change the database user\'s password (and check the server\'s access log)', severity: 'critical' },
  { id: 'sqlserver-password', name: 'SQL Server connection string with a password', re: /\b(Password|Pwd)\s*=\s*[^;'"\s]{4,}\s*;/i, provider: 'the database server', where: 'Change the database user\'s password', severity: 'high', needsContext: /(Server|Data Source)\s*=/i },
  { id: 'jwt', name: 'JSON web token', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, provider: 'the service that issued it', where: 'Rotate the signing secret (or revoke the token) at the service that issued it', severity: 'medium' },
  { id: 'password-assignment', name: 'Password written in the code', re: /\b(pass(word|wd)?|pwd|secret|api_?key|access_?token|auth_?token|client_?secret)\b["']?\s*[:=]\s*["']([^"'\s]{8,})["']/i, provider: 'the service it belongs to', where: 'Change it at the service it belongs to, then read it from an environment variable or a secret store', severity: 'high', generic: true }
];
const PLACEHOLDER = /(x{4,}|\*{4,}|your[_-]|example|changeme|placeholder|dummy|sample|test(ing)?[_-]?(key|token|secret|password)|<[^>]+>|\$\{|\{\{|process\.env|os\.environ|getenv|ENV\[|config\.|settings\.|redacted|\.\.\.|password123|hunter2|^pass(word)?$)/i;
function entropy(s) { const m = new Map(); for (const c of s) m.set(c, (m.get(c) || 0) + 1); let e = 0; for (const n of m.values()) { const p = n / s.length; e -= p * Math.log2(p); } return e; }
// A string assigned to a secret-sounding name that is too random to be ordinary text.
const ASSIGN_RANDOM = /\b([A-Za-z_]*(key|token|secret|password|passwd|credential|auth)[A-Za-z_]*)\b["']?\s*[:=]\s*["']([A-Za-z0-9+/=_\-.]{20,})["']/i;

const CODE_RULES = [
  { id: 'eval', name: 'eval() or new Function() on data', re: /\beval\s*\(|new\s+Function\s*\(/, langs: ['js', 'ts'], severity: 'high', why: 'Running text as code lets anyone who controls that text run their own code.', fix: 'Parse the data instead (JSON.parse), or use a lookup table of allowed operations.', effort: 'M' },
  { id: 'exec-concat', name: 'Shell command built from variables', re: /\b(exec|execSync|spawn|spawnSync)\s*\(\s*(`[^`]*\$\{|[^)]*\+\s*\w)/, langs: ['js', 'ts'], severity: 'high', why: 'A value with ; or && in it runs a second command (command injection).', fix: 'Use execFile/spawn with an argument array and no shell; check values against an allow-list.', effort: 'M' },
  { id: 'sql-concat', name: 'SQL built by joining strings', re: /\b(SELECT|INSERT|UPDATE|DELETE)\b[^;\n]{0,80}["'`]\s*(\+|\$\{)|f["'](SELECT|INSERT|UPDATE|DELETE)\b[^"']*\{|\$"(SELECT|INSERT|UPDATE|DELETE)\b[^"]*\{|\.format\(.*\b(SELECT|INSERT|UPDATE|DELETE)\b/i, langs: ['js', 'ts', 'py', 'cs', 'php', 'java', 'go', 'rb'], severity: 'high', why: 'Text from a user joined into SQL can change the query (SQL injection): read or delete other people\'s data.', fix: 'Use parameters (? or @name placeholders) and pass the values separately.', effort: 'M' },
  { id: 'inner-html', name: 'HTML written from data (innerHTML)', re: /\.(innerHTML|outerHTML)\s*\+?=\s*(?!['"`]\s*['"`;])[^;]*(\$\{|\+\s*\w)|dangerouslySetInnerHTML/, langs: ['js', 'ts', 'jsx', 'tsx', 'html'], severity: 'medium', why: 'Data put into the page as HTML can carry a script (cross-site scripting).', fix: 'Use textContent, or escape the values first; in React avoid dangerouslySetInnerHTML or sanitise with a vetted library.', effort: 'S' },
  { id: 'py-shell', name: 'Shell command from Python with shell=True or os.system', re: /subprocess\.\w+\([^)]*shell\s*=\s*True|\bos\.system\s*\(|\bos\.popen\s*\(/, langs: ['py'], severity: 'high', why: 'Values in the command can run other commands (command injection).', fix: 'Use subprocess.run([...], shell=False) with an argument list.', effort: 'S' },
  { id: 'py-pickle', name: 'Unsafe deserialisation (pickle, yaml.load)', re: /\bpickle\.loads?\s*\(|\byaml\.load\s*\((?![^)]*Loader\s*=\s*yaml\.SafeLoader)|\bmarshal\.loads?\s*\(/, langs: ['py'], severity: 'high', why: 'Loading untrusted pickle or YAML can run code on your machine.', fix: 'Use json, or yaml.safe_load; never unpickle data from outside.', effort: 'S' },
  { id: 'cs-binaryformatter', name: 'Unsafe deserialisation (BinaryFormatter and friends)', re: /\b(BinaryFormatter|NetDataContractSerializer|LosFormatter|SoapFormatter)\b|TypeNameHandling\s*=\s*TypeNameHandling\.(All|Auto|Objects)/, langs: ['cs'], severity: 'high', why: 'These deserialisers can be made to run code from crafted input; Microsoft marks BinaryFormatter as dangerous.', fix: 'Use System.Text.Json (or JSON with TypeNameHandling.None).', effort: 'M' },
  { id: 'cs-process', name: 'Process started with a command built from variables', re: /Process\.Start\s*\([^)]*\+|Arguments\s*=\s*[^;]*\+|Arguments\s*=\s*\$"/, langs: ['cs'], severity: 'medium', why: 'Values joined into a command line can add their own arguments or commands.', fix: 'Use ProcessStartInfo.ArgumentList.Add() for each argument; check values against an allow-list.', effort: 'S' },
  { id: 'tls-off', name: 'Certificate checks switched off', re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=?\s*['"]?0|verify\s*=\s*False|ServerCertificateValidationCallback\s*[+]?=[^;]*true|InsecureSkipVerify\s*:\s*true|CURLOPT_SSL_VERIFYPEER\s*,\s*(0|false)/i, langs: ['js', 'ts', 'py', 'cs', 'go', 'php'], severity: 'high', why: 'Without certificate checks, anyone on the network can read and change the traffic (man in the middle).', fix: 'Remove the override; for a private certificate, trust that certificate specifically.', effort: 'S' },
  { id: 'debug-on', name: 'Debug mode left on', re: /\bDEBUG\s*=\s*True\b|app\.run\([^)]*debug\s*=\s*True|"Debug"\s*:\s*true|app\.UseDeveloperExceptionPage\(\)(?![^\n]*IsDevelopment)/, langs: ['py', 'cs', 'json', 'js'], severity: 'medium', why: 'Debug pages show code, settings and sometimes a console to anyone who triggers an error.', fix: 'Switch debug on only through an environment setting that is off in production.', effort: 'S' },
  { id: 'weak-hash', name: 'MD5 or SHA-1 used for passwords or tokens', re: /\b(md5|sha1)\b[^\n]{0,60}\b(pass(word)?|pwd|token|secret)|\b(pass(word)?|pwd)\b[^\n]{0,60}\b(md5|sha1)\b|MD5\.Create\(\)|SHA1\.Create\(\)|createHash\(\s*['"](md5|sha1)['"]/i, langs: ['js', 'ts', 'py', 'cs', 'php', 'java', 'go'], severity: 'medium', why: 'MD5 and SHA-1 are fast to crack; stolen password hashes can be reversed.', fix: 'Use bcrypt, scrypt or Argon2 for passwords; SHA-256 or better for other hashes.', effort: 'M' },
  { id: 'insecure-random', name: 'Math.random() for something secret', re: /Math\.random\(\)[^\n]{0,60}\b(token|secret|password|key|id|nonce|salt)\b|\b(token|secret|password|nonce|salt)\b[^\n]{0,40}Math\.random\(\)/i, langs: ['js', 'ts'], severity: 'medium', why: 'Math.random() can be predicted; tokens made with it can be guessed.', fix: 'Use crypto.randomUUID() or crypto.getRandomValues().', effort: 'S' },
  { id: 'cors-any', name: 'CORS open to every website', re: /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"]|cors\(\s*\)|origin\s*:\s*['"]\*['"]|AllowAnyOrigin\(\)/, langs: ['js', 'ts', 'cs', 'py'], severity: 'low', why: 'Any website can call this API from a visitor\'s browser.', fix: 'List the origins that may call it.', effort: 'S' },
  { id: 'http-url', name: 'Plain http:// address for a remote service', re: /["'`]http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w.-]+\.(local|test|lan|internal)\b|schemas\.|www\.w3\.org|example\.)[\w.-]+\.[a-z]{2,}/i, langs: ['js', 'ts', 'py', 'cs', 'json', 'php', 'java', 'go'], severity: 'low', why: 'Traffic to it can be read and changed on the way.', fix: 'Use https://.', effort: 'S' }
];
const LANG = { '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'jsx', '.ts': 'ts', '.tsx': 'tsx', '.py': 'py', '.cs': 'cs', '.php': 'php', '.java': 'java', '.go': 'go', '.rb': 'rb', '.html': 'html', '.htm': 'html', '.json': 'json' };
const TEXT_EXT = /\.(js|mjs|cjs|jsx|ts|tsx|py|cs|php|java|go|rb|html?|json|ya?ml|toml|ini|cfg|conf|config|env|properties|xml|sh|bat|cmd|ps1|txt|md|sql|csproj|sln|gradle|tf|tfvars|dockerfile)$|(^|[\\/])(Dockerfile|\.env[\w.-]*|\.npmrc|\.pypirc|\.netrc|credentials|id_rsa|id_ed25519|id_ecdsa)$/i;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', 'bin', 'obj', '.next', 'vendor', '__pycache__', '.venv', 'venv', 'coverage', '.vs', '.idea', 'target']);
const SECRET_FILES = /(^|[\\/])(\.env(\.(local|production|prod|dev|development|staging))?|id_rsa|id_dsa|id_ecdsa|id_ed25519|[\w-]+\.pem|[\w-]+\.pfx|[\w-]+\.p12|[\w-]+\.keystore|credentials\.json|service[-_]account[\w-]*\.json|\.npmrc|\.pypirc|\.netrc|secrets?\.(json|ya?ml))$/i;
const SEV_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

// ---------- helpers ----------
function git(args, cwd, timeout = 180000) {
  return new Promise((resolve, reject) => execFile('git', args, { cwd, windowsHide: true, timeout, maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, out) => e ? reject(e) : resolve(String(out))));
}
const redact = (s) => { s = String(s); return s.length <= 10 ? `${s.slice(0, 2)}…` : `${s.slice(0, 4)}…${s.slice(-2)} (${s.length} characters)`; };
const withoutSecrets = (line) => secretHits(line).reduce((s, h) => s.replaceAll(h.value, redact(h.value)), line);   // 5.0: the report never holds the key itself
const fid = (...parts) => crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 12);
const isTestPath = (p) => /(^|[\\/])(test|tests|__tests__|spec|fixtures?|mocks?|examples?|samples?|docs?)[\\/]|\.(test|spec)\.\w+$/i.test(p);
function secretHits(line) {
  const hits = [];
  for (const r of SECRET_RULES) {
    const m = line.match(r.re); if (!m) continue;
    if (r.needsContext && !r.needsContext.test(line)) continue;
    const value = r.generic ? m[3] : m[0];
    // A connection string is judged by its password only ("db.example.org" as a host is still a real password).
    const secretPart = r.id === 'connection-string' ? (value.match(/:\/\/[^:@/]+:([^@]+)@/)?.[1] || value) : value;
    if (!value || PLACEHOLDER.test(secretPart) || (r.generic && (entropy(value) < 3 || /^[a-z]+$/i.test(value)))) continue;
    hits.push({ rule: r, value });
  }
  if (!hits.length) {
    const m = line.match(ASSIGN_RANDOM);
    if (m && !PLACEHOLDER.test(m[3]) && !PLACEHOLDER.test(line) && entropy(m[3]) >= 4.2 && /[0-9]/.test(m[3]) && /[a-zA-Z]/.test(m[3])) hits.push({ rule: { id: 'high-entropy', name: `Random-looking value in "${m[1]}"`, provider: 'the service it belongs to', where: 'If it is a real key: revoke or change it there, then read it from an environment variable', severity: 'medium' }, value: m[3] });
  }
  return hits;
}
function cleanupPlan(rule, where, inHistoryOnly, isPublic) {
  return [
    `1. Revoke or rotate it at ${rule.provider} first (only you can): ${rule.where}. Until then, anyone with a copy of the repository${isPublic ? ' (it is public: that is anyone)' : ''} can use it.`,
    inHistoryOnly ? '2. It is no longer in the current files, only in the history.' : `2. Remove it from ${where} on a branch (the assistant can do this with github_start_work): read it from an environment variable or a secret store instead, and add the file to .gitignore if it is a secrets file.`,
    '3. Decide about the history: rewriting it (git filter-repo, then a force-push) removes the old copies from GitHub, but everyone with a clone keeps theirs, every fork and pull request keeps it, and every collaborator must re-clone. The app never rewrites history or force-pushes; once the secret is revoked, the old copy is harmless, which is why step 1 matters most.'
  ];
}

// ---------- the scans ----------
async function walkFiles(root, out = [], rel = '') {
  let entries; try { entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) await walkFiles(root, out, r); }
    else if (e.isFile()) out.push(r);
    if (out.length > 20000) break;
  }
  return out;
}
async function scanWorkingTree(root, ctx) {
  const files = await walkFiles(root);
  const findings = [];
  const tracked = new Set((await git(['ls-files', '-z'], root).catch(() => '')).split('\0').filter(Boolean));
  for (const rel of files) {
    if (!tracked.has(rel)) continue;   // what is not in the repository is not shared
    if (SECRET_FILES.test(rel) && !/\.(example|sample|template|dist)$/i.test(rel)) findings.push({ id: fid('secret-file', rel), kind: 'repo', severity: ctx.isPublic ? 'critical' : 'high', title: `A secrets file is in the repository: ${rel}`, file: rel, line: 0, why: 'Files like this hold keys or passwords; everyone with the repository has them.', fix: `Revoke what is in it, remove the file on a branch, and add ${path.basename(rel)} to .gitignore. A ${path.basename(rel)}.example with empty values can show what is needed.`, effort: 'S' });
    const full = path.join(root, rel);
    let st; try { st = await fsp.stat(full); } catch { continue; }
    if (st.size > 1024 * 1024 || !TEXT_EXT.test(rel)) continue;
    let text; try { text = await fsp.readFile(full, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    const lang = LANG[path.extname(rel).toLowerCase()] || '';
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.length > 2000) continue;
      for (const h of secretHits(line)) {
        const test = isTestPath(rel);
        findings.push({ id: fid('secret', h.rule.id, rel, h.value), kind: 'secret', rule: h.rule.id, severity: test && h.rule.severity !== 'critical' ? 'low' : h.rule.severity, title: `${h.rule.name} in ${rel}`, file: rel, line: i + 1, evidence: redact(h.value), why: `${h.rule.name}: anyone with the repository can use it${ctx.isPublic ? ', and the repository is public' : ''}.${test ? ' It is in a test or example file; if it is a real key it matters just as much.' : ''}`, fix: cleanupPlan(h.rule, rel, false, ctx.isPublic).join('\n'), effort: 'M', fingerprint: sha(h.value) });
      }
      if (!lang) continue;
      for (const r of CODE_RULES) {
        if (!r.langs.includes(lang) || !r.re.test(line)) continue;
        if (/^\s*(\/\/|#|\*|<!--)/.test(line)) continue;   // a comment
        findings.push({ id: fid('code', r.id, rel, i + 1), kind: 'code', rule: r.id, severity: isTestPath(rel) ? 'low' : r.severity, title: `${r.name} in ${rel}`, file: rel, line: i + 1, evidence: withoutSecrets(line).trim().slice(0, 200), why: r.why, fix: r.fix, effort: r.effort });
      }
    }
  }
  return { findings, files: files.length, tracked: tracked.size };
}
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
// Every line ever added, in every commit on every branch: secrets that were removed later are still there.
async function scanHistory(root, ctx, current) {
  const seen = new Set(current.filter(f => f.fingerprint).map(f => f.fingerprint));
  const findings = [];
  let out = '';
  try { out = await git(['log', '--all', '-p', '--no-color', '--no-ext-diff', '--unified=0', '--format=@@commit %H %ad', '--date=short', '-M'], root, 600000); }
  catch (e) { return { findings, commits: 0, error: e.message }; }
  let commit = '', date = '', file = '', commits = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('@@commit ')) { [, commit, date] = line.split(' '); commits++; continue; }
    if (line.startsWith('+++ b/')) { file = line.slice(6); continue; }
    if (!line.startsWith('+') || line.startsWith('+++') || line.length > 2000) continue;
    for (const h of secretHits(line.slice(1))) {
      const fp = sha(h.value);
      if (seen.has(fp)) continue;
      seen.add(fp);
      findings.push({ id: fid('history', h.rule.id, fp), kind: 'secret', rule: h.rule.id, severity: h.rule.severity === 'critical' ? 'critical' : 'high', title: `${h.rule.name} in the history (${file})`, file, line: 0, commit: commit.slice(0, 10), date, evidence: redact(h.value), why: `It is not in the current files, but it is in commit ${commit.slice(0, 10)} (${date}), and every copy of the repository has the history${ctx.isPublic ? ' (it is public)' : ''}.`, fix: cleanupPlan(h.rule, file, true, ctx.isPublic).join('\n'), effort: 'M', fingerprint: fp });
    }
  }
  return { findings, commits };
}
async function scanHygiene(root, ctx) {
  const findings = [];
  const tracked = (await git(['ls-files', '-z'], root).catch(() => '')).split('\0').filter(Boolean);
  let ignore = ''; try { ignore = await fsp.readFile(path.join(root, '.gitignore'), 'utf8'); } catch {}
  const hasEnvCode = tracked.some(f => /\.(js|ts|py|cs|php|go|rb)$/i.test(f));
  if (hasEnvCode && !/^\s*\.env\b|^\s*\*\.env|^\s*\.env\*/m.test(ignore)) findings.push({ id: fid('gitignore-env'), kind: 'repo', severity: 'low', title: '.gitignore does not exclude .env files', file: '.gitignore', line: 0, why: 'A .env file with keys could be committed by accident.', fix: 'Add .env and .env.* (keep .env.example) to .gitignore.', effort: 'S' });
  if (tracked.some(f => /(^|\/)node_modules\//.test(f))) findings.push({ id: fid('node-modules'), kind: 'repo', severity: 'low', title: 'node_modules is committed', file: 'node_modules/', line: 0, why: 'Thousands of third-party files in the repository hide real changes and old vulnerable versions.', fix: 'Remove it from the repository (git rm -r --cached node_modules) and add it to .gitignore.', effort: 'S' });
  if (ctx.protection) {
    if (ctx.protection.state === 'none') findings.push({ id: fid('protection', ctx.defaultBranch), kind: 'repo', severity: 'medium', title: `The default branch "${ctx.defaultBranch}" is not protected`, file: '', line: 0, why: 'Anyone with write access (or a leaked token) can push straight to it or force-push over its history.', fix: 'GitHub → the repository → Settings → Branches (or Rules) → add a rule for the default branch: require a pull request, block force pushes and deletion.', effort: 'S' });
    if (ctx.protection.state === 'unknown') findings.push({ id: fid('protection-unknown', ctx.defaultBranch), kind: 'repo', severity: 'low', title: `Could not check whether "${ctx.defaultBranch}" is protected`, file: '', line: 0, why: ctx.protection.why, fix: 'Give the token "Administration: read-only" to let audits check branch protection, or check it yourself under Settings → Branches.', effort: 'S' });
  }
  return findings;
}

// ---------- dependencies (OSV, opt-in) ----------
async function readJson(p) { try { return JSON.parse(await fsp.readFile(p, 'utf8')); } catch { return null; } }
async function dependencies(root) {
  const out = [];
  const files = await walkFiles(root);
  for (const rel of files) {
    const base = path.basename(rel).toLowerCase();
    const full = path.join(root, rel);
    if (base === 'package-lock.json') {
      const j = await readJson(full);
      for (const [k, v] of Object.entries(j?.packages || {})) { if (!k || !v?.version || v.link) continue; out.push({ ecosystem: 'npm', name: v.name || k.split('node_modules/').pop(), version: v.version, file: rel, dev: !!v.dev }); }
      for (const [k, v] of Object.entries(j?.dependencies || {})) if (v?.version && !j?.packages) out.push({ ecosystem: 'npm', name: k, version: v.version, file: rel, dev: !!v.dev });
    } else if (base === 'package.json' && !files.includes(rel.replace(/package\.json$/i, 'package-lock.json'))) {
      const j = await readJson(full);
      for (const [name, spec] of Object.entries({ ...(j?.dependencies || {}), ...(j?.devDependencies || {}) })) { const v = String(spec).match(/^[~^=]?(\d+\.\d+\.\d+[\w.-]*)$/); if (v) out.push({ ecosystem: 'npm', name, version: v[1], file: rel, approx: /^[~^]/.test(spec) }); }
    } else if (/^requirements.*\.txt$/.test(base)) {
      for (const line of (await fsp.readFile(full, 'utf8').catch(() => '')).split(/\r?\n/)) { const m = line.match(/^\s*([A-Za-z0-9_.-]+)\s*==\s*([\w.-]+)/); if (m) out.push({ ecosystem: 'PyPI', name: m[1], version: m[2], file: rel }); }
    } else if (/\.csproj$/.test(base) || base === 'directory.packages.props') {
      const text = await fsp.readFile(full, 'utf8').catch(() => '');
      for (const m of text.matchAll(/<Package(Reference|Version)\s+Include="([^"]+)"\s+Version="([^"]+)"/g)) out.push({ ecosystem: 'NuGet', name: m[2], version: m[3], file: rel });
    } else if (base === 'go.mod') {
      for (const m of (await fsp.readFile(full, 'utf8').catch(() => '')).matchAll(/^\s*([\w./-]+\.[\w./-]+)\s+v([\w.+-]+)/gm)) out.push({ ecosystem: 'Go', name: m[1], version: m[2], file: rel });
    }
  }
  // One entry per package and version.
  const seen = new Set();
  return out.filter(d => { const k = `${d.ecosystem}|${d.name}|${d.version}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
const OSV = 'https://api.osv.dev';
let osvBase = OSV;
function osvSeverity(v) {
  const s = String(v?.database_specific?.severity || '').toLowerCase();
  if (['critical', 'high', 'moderate', 'medium', 'low'].includes(s)) return s === 'moderate' ? 'medium' : s;
  const score = Math.max(0, ...(v?.severity || []).map(x => Number(String(x.score).match(/^\d+(\.\d+)?$/)?.[0]) || 0));
  return score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : score > 0 ? 'low' : 'medium';
}
function fixedIn(v, d) {
  const fixed = [];
  for (const a of v.affected || []) if (a.package?.name?.toLowerCase() === d.name.toLowerCase()) for (const r of a.ranges || []) for (const e of r.events || []) if (e.fixed) fixed.push(e.fixed);
  return [...new Set(fixed)].slice(0, 3);
}
async function scanDependencies(root, { signal } = {}) {
  const list = await dependencies(root);
  if (!list.length) return { findings: [], packages: 0 };
  await deps.privacy.check(osvBase, 'osv');
  const findings = [], details = new Map();
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500);
    const r = await fetch(`${osvBase}/v1/querybatch`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'Overwatch' }, body: JSON.stringify({ queries: chunk.map(d => ({ package: { ecosystem: d.ecosystem, name: d.name }, version: d.version })) }), signal: signal || AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`The vulnerability database (osv.dev) answered HTTP ${r.status}.`);
    const res = (await r.json()).results || [];
    for (const [j, x] of res.entries()) for (const v of x.vulns || []) {
      const d = chunk[j];
      if (!details.has(v.id)) { try { const dr = await fetch(`${osvBase}/v1/vulns/${encodeURIComponent(v.id)}`, { headers: { 'User-Agent': 'Overwatch' }, signal: AbortSignal.timeout(30000) }); details.set(v.id, dr.ok ? await dr.json() : v); } catch { details.set(v.id, v); } }
      const full = details.get(v.id);
      const fix = fixedIn(full, d);
      const sev = osvSeverity(full);
      findings.push({ id: fid('dep', d.ecosystem, d.name, d.version, v.id), kind: 'dependency', severity: d.dev && sev !== 'critical' ? (sev === 'high' ? 'medium' : 'low') : sev, title: `${d.name} ${d.version}: ${(full.summary || v.id).slice(0, 140)}`, file: d.file, line: 0, evidence: [v.id, ...(full.aliases || []).filter(a => /^CVE-/.test(a))].slice(0, 3).join(', '), why: `${d.ecosystem} package ${d.name} ${d.version}${d.dev ? ' (used only while developing)' : ''} has a known vulnerability (${v.id}).${d.approx ? ' The version is read from package.json, so the installed one may differ.' : ''}`, fix: fix.length ? `Update ${d.name} to ${fix.join(' or ')} or later, then run the tests.` : `No fixed version is listed yet; see ${v.id} on osv.dev for advice, or replace the package.`, effort: fix.length ? 'S' : 'M', url: `https://osv.dev/vulnerability/${encodeURIComponent(v.id)}` });
    }
  }
  deps.privacy.record({ purpose: 'osv', destination: 'api.osv.dev', allowed: true, reason: `Checked ${list.length} package names and versions for known vulnerabilities (nothing else sent)` });
  return { findings, packages: list.length };
}

// ---------- one repository ----------
async function auditRepo({ full, root, isPublic = false, defaultBranch = '', checkDependencies = false, protection = null, onProgress = () => {}, signal } = {}) {
  if (!root || !fs.existsSync(path.join(root, '.git'))) throw new Error(`${full} is not cloned on this computer. Clone it first.`);
  const started = Date.now();
  const ctx = { isPublic, defaultBranch, protection };
  onProgress({ step: 'files', note: 'Reading the files…' });
  const tree = await scanWorkingTree(root, ctx);
  onProgress({ step: 'history', note: 'Reading the whole history for secrets…' });
  const hist = await scanHistory(root, ctx, tree.findings);
  // 5.0: said, not swallowed: a history that could not be read looked like a clean one.
  if (hist.error) hist.findings.push({ id: fid('history-unread'), kind: 'repo', severity: 'medium', title: 'The history could not be read, so old secrets were not looked for', file: '', line: 0, why: String(hist.error).split('\n')[0].slice(0, 200), fix: 'Update the copy of the repository and run the audit again.', effort: 'S' });
  onProgress({ step: 'hygiene', note: 'Checking the repository settings…' });
  const hyg = await scanHygiene(root, ctx);
  let dep = { findings: [], packages: 0, skipped: !checkDependencies };
  if (checkDependencies) { onProgress({ step: 'dependencies', note: 'Looking up dependencies in osv.dev…' }); try { dep = await scanDependencies(root, { signal }); } catch (e) { dep = { findings: [], packages: 0, error: e.message }; } }
  else dep.packages = (await dependencies(root)).length;
  const findings = [...tree.findings, ...hist.findings, ...hyg, ...dep.findings].sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.kind.localeCompare(b.kind) || String(a.file).localeCompare(String(b.file)));
  // Keep your earlier decisions (fix now, later, accepted, not a problem) for findings seen before.
  const before = await load(full);
  const marks = new Map((before?.findings || []).filter(f => f.mark).map(f => [f.id, f.mark]));
  for (const f of findings) if (marks.has(f.id)) f.mark = marks.get(f.id);
  // 3.7: what is new since the last audit of this repository (the report can show only those).
  if (before) { const old = new Set(before.findings.map(b => b.id)); for (const f of findings) if (!old.has(f.id)) f.isNew = true; }
  const result = { full, at: new Date().toISOString(), ms: Date.now() - started, head: (await git(['rev-parse', '--short', 'HEAD'], root).catch(() => '')).trim(), files: tree.tracked, commits: hist.commits, packages: dep.packages, dependencies: checkDependencies ? (dep.error ? `failed: ${dep.error}` : 'checked') : 'not checked (switched off)', counts: count(findings), findings, newSince: before ? findings.filter(f => !before.findings.some(b => b.id === f.id)).length : null, fixedSince: before ? before.findings.filter(b => !findings.some(f => f.id === b.id)).length : null };
  await save(full, result);
  onProgress({ step: 'done' });
  return result;
}
function count(findings) { const c = { critical: 0, high: 0, medium: 0, low: 0 }; for (const f of findings) c[f.severity]++; return c; }
const fileFor = (full) => path.join(auditsDir(), `${String(full).replace(/[^\w.-]+/g, '__')}.json`);
async function save(full, result) { safe.writeJson(fileFor(full), result); }
async function load(full) { try { return JSON.parse(await fsp.readFile(fileFor(full), 'utf8')); } catch { return null; } }
async function list() {
  let names = []; try { names = (await fsp.readdir(auditsDir())).filter(n => n.endsWith('.json')); } catch {}
  const out = [];
  for (const n of names) { try { const r = JSON.parse(await fsp.readFile(path.join(auditsDir(), n), 'utf8')); out.push({ full: r.full, at: r.at, counts: r.counts, dependencies: r.dependencies, head: r.head }); } catch {} }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
const MARKS = ['fix-now', 'later', 'accepted', 'not-a-problem', ''];
async function mark(full, id, value) {
  if (!MARKS.includes(value)) throw new Error('Mark is fix-now, later, accepted, not-a-problem or empty.');
  const r = await load(full); if (!r) throw new Error('No audit for that repository yet.');
  const f = r.findings.find(x => x.id === id); if (!f) throw new Error('That finding is not in the last audit.');
  if (value) f.mark = value; else delete f.mark;
  await save(full, r);
  return f;
}
// ---------- your own running site (only when you name it and confirm it is yours) ----------
// Safe, read-only checks, at most four requests: the page's security headers, the certificate's expiry, and whether
// /.git/HEAD or /.env can be downloaded. Nothing is sent but plain GET requests; nothing is tried or guessed.
async function checkSite(url, { owned = false } = {}) {
  if (owned !== true) throw new Error('A site is checked only when you confirm it is yours.');
  let u; try { u = new URL(String(url).trim()); } catch { throw new Error('Enter the site address, for example https://example.com'); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error('Use an http(s) address without a user name or password.');
  await deps.privacy.check(u.origin, 'web');
  const findings = [], started = Date.now();
  const get = (p, max = 20000) => fetch(new URL(p, u.origin), { redirect: 'manual', headers: { 'User-Agent': 'Overwatch-audit (your own site check)' }, signal: AbortSignal.timeout(10000) }).then(async r => ({ status: r.status, headers: r.headers, text: r.status === 200 ? (await r.text()).slice(0, max) : '' }));
  const add = (key, severity, title, why, fix) => findings.push({ id: fid('site', u.host, key), kind: 'site', severity, title, file: u.origin, line: 0, why, fix, effort: 'S' });
  if (u.protocol === 'http:') add('http', 'high', `${u.host} is served over plain http`, 'Everything sent to and from it can be read and changed on the way.', 'Serve it over https (a free certificate from Let\'s Encrypt or your host) and redirect http to https.');
  const page = await get(u.pathname || '/');
  const h = (n) => page.headers.get(n) || '';
  if (u.protocol === 'https:' && !h('strict-transport-security')) add('hsts', 'medium', 'No Strict-Transport-Security header', 'Browsers may still try plain http first, where the connection can be taken over.', 'Send Strict-Transport-Security: max-age=31536000; includeSubDomains');
  if (!h('content-security-policy')) add('csp', 'medium', 'No Content-Security-Policy header', 'Without it, an injected script runs with the page\'s full rights.', 'Add a Content-Security-Policy that lists where scripts may come from.');
  if (!/nosniff/i.test(h('x-content-type-options'))) add('nosniff', 'low', 'No X-Content-Type-Options: nosniff', 'Browsers may guess a file\'s type and run it as a script.', 'Send X-Content-Type-Options: nosniff');
  if (!h('x-frame-options') && !/frame-ancestors/i.test(h('content-security-policy'))) add('frames', 'low', 'The site can be framed by other sites', 'Another site can show it inside a frame and trick visitors into clicking (clickjacking).', 'Send X-Frame-Options: DENY, or frame-ancestors in the Content-Security-Policy.');
  const banner = [h('server'), h('x-powered-by'), h('x-aspnet-version')].filter(x => /\d/.test(x)).join(', ');
  if (banner) add('banner', 'low', `The server says what it runs: ${banner.slice(0, 80)}`, 'Version numbers tell attackers which known weaknesses to try.', 'Hide version numbers in the server\'s settings.');
  const git = await get('/.git/HEAD', 200).catch(() => null);
  if (git?.status === 200 && /^ref:\s*refs\//.test(git.text.trim())) add('git', 'critical', 'The .git folder can be downloaded', 'Anyone can download the source code and its whole history, including any secrets ever committed.', 'Block /.git on the server (or deploy without it), then treat secrets in the history as leaked.');
  const env = await get('/.env', 2000).catch(() => null);
  if (env?.status === 200 && /^[A-Z][A-Z0-9_]*=/m.test(env.text) && !/<html/i.test(env.text)) add('env', 'critical', 'The .env file can be downloaded', 'It usually holds passwords and keys; they are public now.', 'Remove it from the web folder, block dot-files on the server, and change every key and password that was in it.');
  if (u.protocol === 'https:') {
    const cert = await new Promise((resolve) => { const s = require('node:tls').connect({ host: u.hostname, port: Number(u.port) || 443, servername: u.hostname, timeout: 8000 }, () => { const c = s.getPeerCertificate(); resolve({ to: c?.valid_to, ok: s.authorized, err: s.authorizationError }); s.end(); }); s.on('error', () => resolve(null)); s.on('timeout', () => { s.destroy(); resolve(null); }); });
    if (cert && !cert.ok) add('cert', 'high', `The certificate is not trusted (${cert.err})`, 'Browsers warn visitors, and the connection may not be private.', 'Install a certificate from a trusted authority for this name.');
    const days = cert?.to ? Math.floor((new Date(cert.to) - Date.now()) / 86400000) : null;
    if (days !== null && days < 21) add('expiry', days < 0 ? 'critical' : 'medium', days < 0 ? 'The certificate has expired' : `The certificate expires in ${days} days`, 'When it expires, browsers block the site.', 'Renew it (and switch on automatic renewal).');
  }
  deps.privacy.record({ purpose: 'web', destination: u.origin, allowed: true, reason: 'Your own site, checked at your request (headers, certificate, /.git/HEAD and /.env; read-only)' });
  return { site: u.origin, at: new Date().toISOString(), ms: Date.now() - started, counts: count(findings), findings: findings.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]) };
}
// ---------- the report across all repositories (3.7) ----------
// Every finding of the last audit of every repository, with the repository, filtered and sorted the same way for
// the page and for the exports. filter: { severity: [..] | '', repo, kind, mark: 'open' | 'all' | <mark>, onlyNew,
// text }, sort: 'severity' | 'repo' | 'effort' | 'kind'.
const EFFORT = { S: 0, M: 1, L: 2 };
async function report() {
  const audits = [];
  for (const a of await list()) { const r = await load(a.full); if (r) audits.push(r); }
  const findings = audits.flatMap(r => r.findings.map(f => ({ ...f, repo: r.full, audited: r.at })));
  return { at: new Date().toISOString(), repos: audits.map(r => ({ full: r.full, at: r.at, head: r.head, counts: r.counts, dependencies: r.dependencies, newSince: r.newSince, fixedSince: r.fixedSince })), counts: count(findings), findings };
}
function filterFindings(findings, filter = {}, sort = 'severity') {
  const sev = Array.isArray(filter.severity) ? filter.severity : filter.severity ? [filter.severity] : [];
  const text = String(filter.text || '').toLowerCase().trim();
  const out = findings.filter(f =>
    (!sev.length || sev.includes(f.severity)) && (!filter.repo || f.repo === filter.repo) && (!filter.kind || f.kind === filter.kind) &&
    (!filter.onlyNew || f.isNew) &&
    (!filter.mark || filter.mark === 'all' || (filter.mark === 'open' ? !['accepted', 'not-a-problem'].includes(f.mark || '') : (f.mark || '') === (filter.mark === 'none' ? '' : filter.mark))) &&
    (!text || [f.title, f.file, f.repo, f.why, f.rule].join(' ').toLowerCase().includes(text)));
  const by = { severity: (a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity], repo: (a, b) => String(a.repo).localeCompare(String(b.repo)), effort: (a, b) => (EFFORT[a.effort] ?? 1) - (EFFORT[b.effort] ?? 1), kind: (a, b) => a.kind.localeCompare(b.kind) };
  const first = by[sort] || by.severity;
  return out.sort((a, b) => first(a, b) || by.severity(a, b) || by.repo(a, b) || String(a.file).localeCompare(String(b.file)) || (a.line || 0) - (b.line || 0));
}
const MARK_TEXT = { 'fix-now': 'Fix now', later: 'Later', accepted: 'Accepted risk', 'not-a-problem': 'Not a problem' };
function markdown(rep, findings, filterNote = '') {
  const c = count(findings);
  const lines = [`# Security audit report`, '', `Made by Overwatch on ${new Date(rep.at).toLocaleString('en-ZA')}. ${findings.length} finding${findings.length === 1 ? '' : 's'}${filterNote ? ` (${filterNote})` : ''}: ${c.critical} critical, ${c.high} high, ${c.medium} medium, ${c.low} low.`, '', 'Secrets are shown only by their start and end.', '', '## Repositories', '', '| Repository | Audited | Commit | Critical | High | Medium | Low | Dependencies |', '|---|---|---|---|---|---|---|---|'];
  for (const r of rep.repos) lines.push(`| ${r.full} | ${String(r.at).slice(0, 16).replace('T', ' ')} | ${r.head} | ${r.counts.critical} | ${r.counts.high} | ${r.counts.medium} | ${r.counts.low} | ${r.dependencies} |`);
  lines.push('', '## Findings', '');
  for (const [i, f] of findings.entries()) {
    lines.push(`### ${i + 1}. [${f.severity.toUpperCase()}] ${f.title.replace(/\n/g, ' ')}`, '', `- **Repository:** ${f.repo}`, `- **Where:** ${f.file ? `\`${f.file}${f.line ? `:${f.line}` : ''}\`` : '(the repository)'}${f.commit ? ` (commit ${f.commit}${f.date ? `, ${f.date}` : ''})` : ''}`, `- **Kind:** ${f.kind}${f.evidence ? ` · seen: \`${f.evidence}\`` : ''}`, `- **Effort:** ${f.effort || '?'}${f.mark ? ` · **your decision:** ${MARK_TEXT[f.mark]}` : ''}${f.isNew ? ' · **new since the last audit**' : ''}`, '', `**Why it matters:** ${f.why}`, '', '**What to do:**', '', ...String(f.fix).split('\n').map(l => l.match(/^\d\./) ? l : `${l}`), '');
  }
  return lines.join('\n');
}
function setTest({ osv } = {}) { if (!/testdata/i.test(deps.dataDir || '')) throw new Error('Only on test profiles.'); if (osv !== undefined) osvBase = osv || OSV; }

module.exports = { report, filterFindings, markdown, checkSite, init, setTest, auditRepo, load, list, mark, dependencies, secretHits, entropy, SECRET_RULES, CODE_RULES, MARKS };
