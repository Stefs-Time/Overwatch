// Quick check of the IMAP test server with the app's own mail client (imapflow), printing anything unknown.
const { start, message } = require('../imap-test-server.cjs');
const { ImapFlow } = require('imapflow');
(async () => {
  const day = 86400000;
  const srv = await start({ mailboxes: {
    INBOX: [message({ from: 'Ann <ann@example.test>', subject: 'Lunch', text: 'Lunch Friday?' }), message({ from: 'News <news@shop.example.test>', subject: 'Sale', headers: { 'List-Unsubscribe': '<mailto:u@shop.example.test>' }, date: new Date(Date.now() - 200 * day), flags: ['\\Seen'] })],
    Trash: [], Archive: [], Sent: []
  } });
  const c = new ImapFlow({ host: '127.0.0.1', port: srv.port, secure: false, auth: { user: 'me@example.test', pass: 'test-pass' }, logger: false });
  try {
    await c.connect();
    console.log('list', (await c.list()).map(f => `${f.path}:${f.specialUse || ''}`).join(' '));
    console.log('status', JSON.stringify(await c.status('INBOX', { messages: true, unseen: true })));
    let lock = await c.getMailboxLock('INBOX', { readOnly: true });
    console.log('search all', await c.search({ all: true }, { uid: true }), 'unseen', await c.search({ seen: false }, { uid: true }), 'or', await c.search({ or: [{ subject: 'sale' }, { from: 'ann' }] }, { uid: true }), 'header', await c.search({ header: { 'list-unsubscribe': '' } }, { uid: true }), 'before', await c.search({ before: new Date(Date.now() - 100 * day) }, { uid: true }));
    for await (const m of c.fetch('1:*', { envelope: true, flags: true, internalDate: true, size: true, headers: ['list-unsubscribe'] }, { uid: true })) console.log('fetch', m.uid, m.envelope.subject, m.envelope.from[0].address, m.envelope.from[0].name, [...m.flags].join(), m.size, String(m.headers || '').trim(), m.internalDate?.toISOString?.());
    const one = await c.fetchOne('1', { source: true, envelope: true }, { uid: true });
    console.log('source bytes', one.source.length);
    lock.release();
    lock = await c.getMailboxLock('INBOX');
    await c.messageFlagsAdd('1', ['\\Flagged'], { uid: true });
    await c.messageMove('2', 'Trash', { uid: true });
    lock.release();
    await c.mailboxCreate('Receipts');
    lock = await c.getMailboxLock('Trash');
    await c.messageDelete('1:*', { uid: true });
    lock.release();
    await c.logout();
    console.log('after', Object.fromEntries(Object.entries(srv.state).map(([k, b]) => [k, b.messages.map(m => `${m.uid}[${[...m.flags].join('')}]`)])));
  } catch (e) { console.log('ERROR', e.message, e.responseText || ''); }
  console.log('unknown:', srv.unknown);
  console.log('log:', srv.log.slice(0, 40).join(' | '));
  await srv.close();
})();
