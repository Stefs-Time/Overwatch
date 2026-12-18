// The built-in browser's rules (3.8): addresses, what the address bar does, which requests may go out, which clicks
// ask first or are refused, which fields are never typed in, how a page is described to the assistant, the only
// <webview> the window may make, and when the Sheriff sees a browser task. Usage: node tests/engine/browser.cjs
const browser = require('../../electron/browser.cjs');
const { BROWSER_ASK } = require('../../electron/sheriff.cjs');
let failures = 0;
const check = (label, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${extra ? ' — ' + extra : ''}`); if (!ok) failures++; };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

// Addresses
check('a bare name gets https://', browser.cleanUrl('example.com/a') === 'https://example.com/a');
check('a local address without a scheme gets http://', browser.cleanUrl('192.168.1.10:8080') === 'http://192.168.1.10:8080/' && browser.cleanUrl('localhost:3000') === 'http://localhost:3000/');
check('file:, javascript: and chrome: are refused', ['file:///C:/x', 'javascript:alert(1)', 'chrome://settings', 'data:text/html,hi'].every(u => throws(() => browser.cleanUrl(u), /Only http and https/)));
check('an address with a user name or password in it is refused', throws(() => browser.cleanUrl('https://me:pw@example.com'), /user name or password/));
check('the address bar: words search with DuckDuckGo', browser.fromAddressBar('red lamps') === 'https://duckduckgo.com/?q=red%20lamps' && browser.fromAddressBar('lamps').startsWith('https://duckduckgo.com/'));
check('…an address opens', browser.fromAddressBar('example.com') === 'https://example.com/' && browser.fromAddressBar('localhost') === 'http://localhost/');

// Which requests may go out
const r = (o) => browser.rule({ mode: 'lan', mainFrame: true, byAssistant: false, ...o });
check('you may open an internet page (not in Strict)', r({ url: 'https://example.com/', kind: 'public' }).allow && !r({ url: 'https://example.com/', kind: 'public', mode: 'strict' }).allow);
check('the assistant may open one only with “Connectors allowed”', !r({ url: 'https://example.com/', kind: 'public', byAssistant: true }).allow && r({ url: 'https://example.com/', kind: 'public', byAssistant: true, mode: 'connectors' }).allow);
check('a page’s own pictures and scripts from the internet load', r({ url: 'https://cdn.example.com/x.js', kind: 'public', mainFrame: false, byAssistant: true }).allow);
check('a local address opens only when you typed it', !r({ url: 'http://192.168.1.1/', kind: 'private' }).allow && (browser.typed('http://192.168.1.1/'), r({ url: 'http://192.168.1.1/', kind: 'private' }).allow));
check('a page reaching another local address is blocked, with the reason', /tried to reach an address on this computer/.test(r({ url: 'http://10.0.0.5/admin', kind: 'private', mainFrame: false }).reason || ''));
browser.typedIn('please open http://127.0.0.1:5000/app and also 10.1.1.1 <file name="x.txt">http://10.9.9.9/</file>');
check('hosts in your own words count as typed, those in attached files do not', browser._typedHosts.has('127.0.0.1:5000') && browser._typedHosts.has('10.1.1.1') && !browser._typedHosts.has('10.9.9.9'));
check('file: and ftp: requests are blocked, data: and blob: pass', !r({ url: 'file:///C:/Windows/win.ini', kind: 'public' }).allow && !r({ url: 'ftp://x/', kind: 'public' }).allow && r({ url: 'data:image/png;base64,AA', kind: 'public', mainFrame: false }).allow);
check('Strict offline blocks everything that goes out', !r({ url: 'https://example.com/a.png', kind: 'public', mode: 'strict', mainFrame: false }).allow);

// Clicks
const it = (o) => ({ ref: 1, tag: 'button', type: '', label: '', inForm: false, ...o });
check('a link is free', browser.clickRisk(it({ tag: 'a', href: 'https://x/about', label: 'About us' })).level === 'free');
check('a tab or a menu button is free', browser.clickRisk(it({ label: 'Show more' })).level === 'free' && browser.clickRisk(it({ role: 'tab', label: 'Reviews' })).level === 'free');
check('a submit button asks', browser.clickRisk(it({ type: 'submit', inForm: true, label: 'Go' })).level === 'ask' && browser.clickRisk(it({ tag: 'input', type: 'submit', label: 'OK' })).level === 'ask');
check('a button in a form without a type submits, so it asks', browser.clickRisk(it({ inForm: true, label: 'Search' })).level === 'ask');
check('Send, Post, Sign up, Delete, Confirm, Subscribe ask', ['Send', 'Post comment', 'Sign up', 'Delete account', 'Confirm', 'Subscribe', 'Add to cart'].every(l => browser.clickRisk(it({ label: l })).level === 'ask'));
check('a “Log out” or “Delete” link asks too', browser.clickRisk(it({ tag: 'a', href: '/logout', label: 'Log out' })).level === 'ask' && browser.clickRisk(it({ tag: 'a', href: '/x', label: 'Delete this post' })).level === 'ask');
check('Pay, Checkout, Buy now, Place order, Donate are locked', ['Pay now', 'Checkout', 'Buy now', 'Place order', 'Donate', 'Confirm and pay', 'Send money'].every(l => browser.clickRisk(it({ label: l })).level === 'locked'));
check('…and so is any button sending a form to a payment page', browser.clickRisk(it({ type: 'submit', inForm: true, label: 'Continue', formAction: 'https://shop.test/checkout' })).level === 'locked' && browser.clickRisk(it({ tag: 'a', href: 'https://www.paypal.com/cgi-bin/x', label: 'Continue' })).level === 'locked');
check('a download link asks', browser.clickRisk(it({ tag: 'a', href: '/f.zip', download: true, label: 'Prices' })).level === 'ask');

// Fields
const f = (o) => ({ ref: 2, tag: 'input', type: 'text', editable: true, label: '', name: '', id: '', autocomplete: '', ...o });
check('a password field is never typed in', /password field/.test(browser.fieldRefusal(f({ type: 'password' }))));
check('card, CVV, expiry, IBAN, account number, one-time code and ID number fields neither', ['Card number', 'CVV', 'Expiry date', 'IBAN', 'Account number', 'One-time code', 'ID number', 'Passport number', 'PIN'].every(l => browser.fieldRefusal(f({ label: l }))), ['Card number', 'CVV', 'Expiry date', 'IBAN', 'Account number', 'One-time code', 'ID number', 'Passport number', 'PIN'].filter(l => !browser.fieldRefusal(f({ label: l }))).join());
check('…also when only the name or autocomplete says so', !!browser.fieldRefusal(f({ name: 'cc_number' })) && !!browser.fieldRefusal(f({ autocomplete: 'cc-exp' })) && !!browser.fieldRefusal(f({ autocomplete: 'one-time-code' })) && !!browser.fieldRefusal(f({ id: 'user_password' })));
check('ordinary fields are fine (name, email, search, message, company)', ['Your name', 'Email', 'Search', 'Message', 'Company', 'Opinion', 'Spinner'].every(l => !browser.fieldRefusal(f({ label: l }))), ['Your name', 'Email', 'Search', 'Message', 'Company', 'Opinion', 'Spinner'].filter(l => browser.fieldRefusal(f({ label: l }))).join());

// How a page is described
const snap = { url: 'https://shop.test/', title: 'Shop', text: 'Lamps\n\n\n\nfor sale', scrollY: 0, height: 3000, view: 800, frames: 1, items: [
  { ref: 1, tag: 'a', href: 'https://shop.test/about', label: 'About' },
  { ref: 2, tag: 'input', type: 'text', editable: true, label: 'Search', value: '' },
  { ref: 3, tag: 'input', type: 'password', editable: true, label: 'Password', value: '' },
  { ref: 4, tag: 'button', type: 'submit', inForm: true, label: 'Sign in' },
  { ref: 5, tag: 'button', label: 'Pay now' },
  { ref: 6, tag: 'select', editable: true, label: 'Colour', value: 'Red', options: ['Red', 'Blue'] },
  { ref: 7, tag: 'input', type: 'checkbox', label: 'Gift wrap', checked: false }] };
const text = browser.format(snap);
check('the page: title, address, text, how far down', /^Page: Shop\nAddress: https:\/\/shop\.test\//.test(text) && /Lamps\n\nfor sale/.test(text) && /Showing 0–800 of 3000/.test(text) && /1 embedded frame/.test(text));
check('…and the numbered list, each with what it is', /\[1\] link “About” → https:\/\/shop\.test\/about/.test(text) && /\[2\] field “Search” \(empty\)/.test(text) && /\[6\] list “Colour” \(now: “Red”\) options: Red \| Blue/.test(text) && /\[7\] tick box “Gift wrap” \(not ticked\)/.test(text), text.split('\n').slice(-7).join(' | '));
check('…marking what the user does and what asks first', /\[3\] password field “Password” — the user fills this in themselves/.test(text) && /\[4\] button “Sign in” — asks the user first/.test(text) && /\[5\] button “Pay now” — payment: the user does this themselves/.test(text));
check('a long page is cut, saying how much more', /…\[\d+ more characters\]/.test(browser.format({ ...snap, text: 'x'.repeat(9000) })));

// The only <webview> the window may make
const wp = { preload: 'C:/evil.js', nodeIntegration: true, contextIsolation: false, sandbox: false, webSecurity: false };
const ok = browser.guardAttach(wp, { partition: 'persist:browser', src: 'about:blank', preload: 'file:///evil.js' });
check('a tab in our profile is allowed, without preload or Node, sandboxed', ok && !wp.preload && wp.nodeIntegration === false && wp.contextIsolation === true && wp.sandbox === true && wp.webSecurity === true);
check('any other profile, or a file: page, is refused', !browser.guardAttach({}, { partition: 'persist:other', src: 'https://x/' }) && !browser.guardAttach({}, { partition: '', src: 'https://x/' }) && !browser.guardAttach({}, { partition: 'persist:browser', src: 'file:///C:/' }));

// When the Sheriff sees a browser task
const yes = ['Open the site in the browser', 'go to bbc.co.uk and read the headlines', 'visit example.com', 'fill in the form on their website', 'Can you browse to the council portal', 'click the link that says pricing'];
const no = ['open notes.txt', 'Open report.pdf and summarise it', 'go to bed', 'open the spreadsheet'];
check('browser tasks are seen', yes.every(t => BROWSER_ASK.test(t)), yes.filter(t => !BROWSER_ASK.test(t)).join(' | '));
check('…files and other things are not', no.every(t => !BROWSER_ASK.test(t)), no.filter(t => BROWSER_ASK.test(t)).join(' | '));

console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);
