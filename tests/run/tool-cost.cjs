// How many characters the ranked tools add to a plain message, full versus short (rough token count = chars / 4).
const fs = require('node:fs');
const path = require('node:path');
const sheriff = require('../../electron/sheriff.cjs');
const src = fs.readFileSync(path.join(__dirname, '../../electron/main.cjs'), 'utf8');
function grab(name) {
  const at = src.indexOf(`function: { name: '${name}'`);
  if (at < 0) return null;
  const start = src.lastIndexOf("{ type: 'function'", at);
  let depth = 0, i = start;
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (!depth) break; } }
  return eval('(' + src.slice(start, i + 1) + ')');
}
const names = ['list_files', 'search_files', 'read_file', 'edit_file', 'write_file', 'delete_file', 'email_inbox', 'email_read', 'email_tidy_suggest', 'email_draft', 'email_send', 'email_manage', 'web_read', 'web_open', 'payment_prepare'];
const tools = names.map(grab).filter(Boolean);
const full = JSON.stringify(tools).length, short = JSON.stringify(tools.map(sheriff.shortTool)).length;
console.log(`${tools.length} tools: full ${full} chars (~${Math.round(full / 4)} tokens), short ${short} chars (~${Math.round(short / 4)} tokens)`);
