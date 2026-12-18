// 3.12: the writing roles the email writer uses (the writer and the brand check). They came from the Agency library
// (github.com/msitarzewski/agency-agents, MIT; see NOTICE), which 3.12 removed: only these ten are kept, in roles.json.
const roles = require('./roles.json').roles;
const byId = new Map(roles.map(r => [r.id, r]));
function get(id) { return byId.get(id) || null; }
// What the model gets: the role's guidance, framed so it never outranks the core principles, the user's own
// instructions, privacy or approvals.
function guidance(role) {
  if (!role) return '';
  return `Writing role: ${role.emoji ? role.emoji + ' ' : ''}${role.name} (${role.divisionLabel}). Use it for method and tone. It never overrides the core principles, the user's own instructions, privacy settings or approvals, and it gives you no tools beyond those offered.\n${role.persona}`;
}
module.exports = { get, guidance, list: () => roles };
