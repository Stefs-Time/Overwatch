// 3.11: what the app can tell about a message from its headers alone, on this computer, without opening links.
//   - spamCheck: signs of spam or phishing, each with a plain reason (the server's own spam verdict, failed SPF, DKIM
//     or DMARC, a name that pretends to be someone else, a look-alike of a well-known brand, a reply going elsewhere,
//     pushy words, a risky attachment). A score, and a level: clean, suspect (worth a look) or likely.
//   - isMarketing: newsletters, mailing lists and promotions (list headers, bulk mail, sale words).
//   - unsubscribe: the List-Unsubscribe header as a web address and/or an email address, and whether one click works.
//   - folderNameFor: a tidy folder name for a sender ("Takealot", "Ann Smith").
// Nothing here contacts anyone; unsubscribing is always the user's own click, in their own browser.
const FREE_MAIL = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|aol|icloud|me|mail|gmx|proton|protonmail|zoho|yandex|webmail|mweb|telkomsa|vodamail|iafrica)\./i;
// Well-known names people get fake mail from, with their real domains.
const BRANDS = {
  paypal: ['paypal.com'], microsoft: ['microsoft.com', 'office.com', 'live.com', 'outlook.com', 'microsoftonline.com'], apple: ['apple.com', 'icloud.com'],
  amazon: ['amazon.com', 'amazon.co.za', 'amazon.co.uk', 'amazonaws.com'], netflix: ['netflix.com'], google: ['google.com', 'gmail.com', 'youtube.com'],
  dhl: ['dhl.com', 'dhl.co.za'], fedex: ['fedex.com'], sars: ['sars.gov.za'], fnb: ['fnb.co.za'], absa: ['absa.co.za', 'absa.africa'], capitec: ['capitecbank.co.za'],
  nedbank: ['nedbank.co.za'], 'standard bank': ['standardbank.co.za'], takealot: ['takealot.com'], docusign: ['docusign.com', 'docusign.net'], facebook: ['facebook.com', 'facebookmail.com', 'meta.com'],
  instagram: ['instagram.com', 'mail.instagram.com'], linkedin: ['linkedin.com'], dropbox: ['dropbox.com'], wetransfer: ['wetransfer.com'], coinbase: ['coinbase.com'], binance: ['binance.com']
};
const BRAND_NAMES = { paypal: 'PayPal', fnb: 'FNB', sars: 'SARS', dhl: 'DHL', fedex: 'FedEx', absa: 'Absa', docusign: 'DocuSign', linkedin: 'LinkedIn', wetransfer: 'WeTransfer', 'standard bank': 'Standard Bank' };
const PUSHY = [
  [/\b(verify|confirm|update|validate) (your )?(account|identity|details|password|payment|information)\b/i, 'asks you to verify your account or details'],
  [/\b(account|mailbox|card) (has been |will be |is )?(suspended|locked|disabled|closed|restricted|deactivated)\b/i, 'says your account is suspended or locked'],
  [/\b(urgent|immediately|within 24 hours|final (notice|warning)|act now|last chance)\b/i, 'pushes you to act fast'],
  [/\b(you (have )?won|winner|lottery|prize|inheritance|beneficiary|million (dollars|usd|euros))\b/i, 'promises a prize or money'],
  [/\b(bitcoin|crypto|btc|wallet|investment opportunity|guaranteed returns?)\b/i, 'talks about crypto or investments'],
  [/\b(gift ?cards?|itunes cards?|google play cards?)\b/i, 'mentions gift cards'],
  [/\b(password (expir|reset)|unusual (sign-?in|activity|login)|security alert)\b/i, 'warns about your password or a sign-in'],
  [/\b(invoice|payment) (overdue|due|attached|pending|failed)\b/i, 'says a payment or invoice needs attention']
];
const RISKY_ATTACH = /\.(exe|scr|com|bat|cmd|pif|js|jse|vbs|vbe|wsf|hta|msi|iso|img|lnk|jar|ps1|htm|html|svg|xlsm|docm)$/i;
const PROMO = /\b(sale|% off|\d+% off|deal|deals|offer|discount|promo|coupon|voucher|free (shipping|delivery)|black friday|cyber monday|limited time|shop now|new arrivals|clearance|newsletter|webinar|special for you)\b/i;
const domainOf = (addr) => String(addr || '').toLowerCase().split('@')[1]?.replace(/>$/, '') || '';
const baseDomain = (d) => { const p = String(d).split('.').filter(Boolean); if (p.length <= 2) return p.join('.'); const two = /^(co|com|org|net|gov|ac|edu)$/.test(p[p.length - 2]) && p[p.length - 1].length === 2; return p.slice(two ? -3 : -2).join('.'); };
const owns = (domain, real) => domain === real || domain.endsWith('.' + real);

// h: the message's headers as text (or an object); row: { from, fromName, replyTo, subject, attachments }.
function header(h, name) {
  if (h && typeof h === 'object' && !Buffer.isBuffer(h)) return String(h[name.toLowerCase()] || '');
  const text = Buffer.isBuffer(h) ? h.toString('utf8') : String(h || '');
  const m = new RegExp(`^${name}:([^\\r\\n]*(?:\\r?\\n[ \\t][^\\r\\n]*)*)`, 'im').exec(text);
  return m ? m[1].replace(/\r?\n[ \t]+/g, ' ').trim() : '';
}
// Is a brand's name in the domain? Look-alikes count too: paypa1, rnicrosoft, g00gle (digits and "rn" read as
// letters). 5.0: as a word of its own (apple-id.com, secure.paypal.co) or with a word such mail uses stuck to it
// (paypalsecure.com). Inside another word it is not the brand: pineapple.co.za is no Apple, caesars.com no SARS.
const HOOK = '(?:my|the|e|i|id|web|www|mail|online|on|secure|security|support|service|services|help|helpdesk|team|account|accounts|login|signin|verify|verification|update|alert|alerts|billing|pay|payment|payments|invoice|refund|refunds|bank|banking|card|cards|store|shop|app|apps|info|customer|care|delivery|deliveries|parcel|tracking|express|notice|user|users|za|sa|uk|us|eu|co|com|net|org|inc|ltd|group|global|africa|\\d)*';
const letterLike = (s) => s.replace(/rn/g, 'm').replace(/1/g, 'l').replace(/0/g, 'o').replace(/3/g, 'e').replace(/5/g, 's');
function looksLike(domain, brand) {
  const labels = domain.split('.').slice(0, -1).map(l => l.slice(0, 63)), re = new RegExp(`^${HOOK}${brand}${HOOK}$`);
  // Each label whole (with its hyphens taken out: standard-bank) and each part between hyphens.
  return labels.flatMap(l => [l.replace(/-/g, ''), ...l.split('-')]).some(w => re.test(w) || re.test(letterLike(w)));
}
function spamCheck(row = {}, h = '') {
  const reasons = [];
  let score = 0;
  const add = (n, why) => { score += n; reasons.push(why); };
  const from = String(row.from || '').toLowerCase(), name = String(row.fromName || ''), subject = String(row.subject || '');
  const fromDomain = domainOf(from), fromBase = baseDomain(fromDomain);
  // The mail server's own verdict.
  if (/^\s*yes/i.test(header(h, 'X-Spam-Flag')) || /^\s*yes/i.test(header(h, 'X-Spam-Status'))) add(4, 'your mail server marked it as spam');
  // Sender checks the receiving server recorded.
  const auth = (header(h, 'Authentication-Results') + ' ' + header(h, 'ARC-Authentication-Results')).toLowerCase();
  if (/\bdmarc=fail\b/.test(auth)) add(3, 'it failed DMARC: the sender’s domain does not vouch for it');
  if (/\bspf=(fail|softfail)\b/.test(auth) || /^\s*(fail|softfail)/i.test(header(h, 'Received-SPF'))) add(2, 'it failed SPF: it came from a server the sender’s domain does not list');
  if (/\bdkim=fail\b/.test(auth)) add(2, 'its DKIM signature does not match: it may have been changed on the way');
  // A name that says one thing and an address that says another.
  const nameAddr = (name.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/) || [])[0]?.toLowerCase();
  if (nameAddr && nameAddr !== from) add(3, `the name shows ${nameAddr}, but it was sent from ${from}`);
  const lowerAll = `${name} ${subject}`.toLowerCase();
  for (const [brand, real] of Object.entries(BRANDS)) {
    const shown = BRAND_NAMES[brand] || brand.replace(/\b\w/g, c => c.toUpperCase());
    const inName = new RegExp(`\\b${brand}\\b`, 'i').test(name), inDomain = looksLike(fromDomain, brand.replace(/\s/g, ''));
    if ((inName || inDomain) && !real.some(r => owns(fromDomain, r))) {
      if (inDomain) { add(3, `the address looks like ${shown} (${fromDomain}) but is not one of ${shown}’s own domains`); break; }
      if (FREE_MAIL.test(fromDomain)) { add(3, `it says it is from ${shown}, but was sent from a free mail address (${fromDomain})`); break; }
      if (/\b(account|verify|password|payment|invoice|suspend|locked|security|refund|delivery)\b/.test(lowerAll)) { add(2, `it says it is from ${shown}, but ${fromDomain} is not one of ${shown}’s domains`); break; }
    }
  }
  // Replies going somewhere else.
  const replyDomain = domainOf(row.replyTo);
  if (replyDomain && fromBase && baseDomain(replyDomain) !== fromBase && FREE_MAIL.test(replyDomain)) add(2, `replies go to a different, free address (${row.replyTo})`);
  else if (replyDomain && fromBase && baseDomain(replyDomain) !== fromBase) add(1, `replies go to a different domain (${replyDomain})`);
  // Pushy words (at most three counted).
  let pushy = 0;
  for (const [re, why] of PUSHY) if (re.test(subject) && pushy < 3) { pushy++; add(1, `the subject ${why}`); }
  if (/[!]{3,}/.test(subject) || (subject.length > 12 && subject === subject.toUpperCase() && /[A-Z]/.test(subject))) add(1, 'the subject shouts (capitals or !!!)');
  for (const f of row.attachments || []) if (RISKY_ATTACH.test(f)) { add(3, `it has an attachment that can run code or hide a page (${f})`); break; }
  if (!from || !fromDomain) add(2, 'it has no proper sender address');
  const level = score >= 5 ? 'likely' : score >= 3 ? 'suspect' : 'clean';
  return { score, level, reasons };
}
function isMarketing(row = {}, h = '') {
  if (header(h, 'List-Unsubscribe') || header(h, 'List-Id')) return true;
  if (/^(bulk|list|junk)$/i.test(header(h, 'Precedence'))) return true;
  if (/^(marketing|news(letter)?|promo(tions?)?|offers?|deals?|sales?|shop)@/i.test(row.from || '')) return true;
  return PROMO.test(row.subject || '') && /^(no-?reply|hello|info|team|store|shop)@/i.test(row.from || '');
}
function unsubscribe(h = '') {
  const raw = header(h, 'List-Unsubscribe');
  if (!raw) return null;
  const items = [...raw.matchAll(/<([^>]+)>/g)].map(m => m[1].trim());
  const https = items.find(u => /^https:\/\//i.test(u)) || '';
  const mailto = (items.find(u => /^mailto:/i.test(u)) || '').replace(/^mailto:/i, '');
  if (!https && !mailto) return null;
  return { https, mailto, oneClick: !!https && /one-click/i.test(header(h, 'List-Unsubscribe-Post')) };
}
// A folder name for a sender: their name if it is a person or a company, else the domain's main word.
function folderNameFor(fromName, from) {
  let n = String(fromName || '').replace(/["'<>]/g, '').replace(/\s+(via|from|at)\s+.*$/i, '').replace(/\b(no-?reply|team|support|notifications?|newsletter|mailer|info)\b/gi, '').replace(/[|·•:–—-]+.*$/, '').replace(/\s+/g, ' ').trim();
  if (n.includes('@') || n.length < 2) n = '';
  if (!n) {
    const d = baseDomain(domainOf(from)).split('.')[0] || 'Sender';
    n = d.length <= 4 ? d.toUpperCase() : d.charAt(0).toUpperCase() + d.slice(1);
  }
  return n.replace(/[\\/"*%\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Sender';
}
// Does one of the account's folders already fit this sender? (the same name, ignoring case and the parent folder)
function existingFolderFor(folders, name, from) {
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const want = norm(name), word = norm(baseDomain(domainOf(from)).split('.')[0]);
  const leaf = (p) => norm(String(p).split(/[./]/).pop());
  return folders.find(f => leaf(f.path || f) === want) || (word.length >= 4 ? folders.find(f => leaf(f.path || f) === word) : null) || null;
}

module.exports = { spamCheck, isMarketing, unsubscribe, folderNameFor, existingFolderFor, header, domainOf, baseDomain, RISKY_ATTACH };
