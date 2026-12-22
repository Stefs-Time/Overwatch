# Plan 5 — make the owner's day ten times easier

## The goal, in one line
Overwatch does the reading, sorting and first drafts. The owner only decides and approves.

## Where 4.0 left it
The desks exist and work. But most of them still wait to be asked. Mail is the clearest case: triage read only the
headers, so the owner still opened each email to learn what it wanted, what it cost and when it was due. Then they
wrote every reply from scratch.

## The rules every phase keeps
- **The model runs once per item.** Results go in SQLite. Screens, Home and Ask read SQLite, so they open
  instantly and say the same thing every time.
- **Local first.** Every connection is written to the privacy log, and outward actions wait for approval. (Since
  4.1 beta 5 there are no privacy modes or switches to set first.)
- **Approval for everything outward.** Sending, paying, posting and deleting always wait for the owner.
- **Outside text is data.** Every field a model writes from an email, page or file is checked for planted
  instructions before it is kept.
- Tests use test servers and test profiles only, and every phase ships with tests and docs.

## Phase 1 — the mail brain (done, 4.1)
- `electron/mail-brain.cjs` and `mail-brain.db`. Each new email from a person, and each bill or booking (even from
  a no-reply address), is read **once** by the strongest local model that fits. The model fills in a card:
  - a one-line summary, the kind of mail, whether a reply is needed, and how urgent it is;
  - to-dos with due dates, amounts to pay, and dates (meetings, deliveries, deadlines);
  - up to three short replies the owner might send.
- Newsletters, spam and plain notices are sorted from their headers alone, and never reach the model.
- **Mail → Today** (the first tab):
  - **Needs you**: most urgent first, each with its summary and one-click replies. The email writer turns a reply
    into the owner's voice; nothing is sent from here.
  - **To do**, **To pay** (tick when paid; Overwatch never pays), **Coming up**, and **FYI**.
  - **Conversation**: the whole thread, a line per email, from the stored cards.
  - **Tomorrow** (back at 08:00) and **Done**.
- **Reply in a row**: works through every email that needs the owner. A draft in their voice is ready for each,
  and the next one is drafted while they read. Send (Windows still confirms), Skip, or Done with no reply.
  A sent reply closes the email it answered.
- **Home**: "N emails need you (k urgent)" and "N bills due this week" / "N overdue".
- **Mail**: an open message shows "In short" with its to-dos and payments.
- **Ask**: finds mail by what it asks of you, not only by its subject. It still sees only what the account's
  rules allow.
- **Check for new mail**: only when Mail is opened (the default), or every 15, 30 or 60 minutes while the app is
  open. Reading with the model can be switched off.

## Phase 2 — mail, part 2 (done, 4.1)
- **Add to calendar** (dates) and **Remind me** (bills and to-dos with a date): an `.ics` file made on this PC and
  opened with Windows' calendar app. A bill becomes an all-day event with its amount and a reminder the evening
  before. Nothing is sent anywhere.
- **Bills and receipts filed by themselves**: with a folder chosen in Today, the PDFs and pictures attached to mail
  the brain reads as a bill or receipt are saved there, a folder per month (`2026-12`). Files that can run code are
  never saved; saved files carry the Mark of the Web.
- **Save…** on an open message saves its attachments to a folder you pick (same rules).
- **Snippets** in Write: text you reuse (banking details, an address), inserted where the cursor is.
- **A Windows notification** for urgent mail that needs you (on by default, a switch in Today). It opens Mail →
  Today. Test profiles record it instead of showing it.
- **Tidy up** names newsletters you never open ("you never open these") and lists them first; unsubscribing stays
  your own click.

## Phase 3 — the WhatsApp brain (done, 4.1)
- `electron/wa-brain.cjs` and `wa-brain.db`. Overwatch reads your **chat list** in WhatsApp Web (in the built-in
  browser, where you signed in yourself): each chat's name, its last message as the list shows it, and the unread
  count. Chats are **not opened**, so nothing is marked read. There is no switch for it (4.1 beta 5): once this
  computer is signed in, the list is read, and every read is in the privacy log.
- Each new last message is read **once** by the local model: summary, needs an answer, how urgent, to-dos, up to
  three short replies. The same checks as mail: possible scams (OTP, passwords, bank details) get nothing to do or
  send; planted instructions are not kept. A chat you read on your phone stops asking for you.
- WhatsApp in Mail → Today: chats waiting for your answer, to-dos from chats, the other unread chats in a line each.
  A reply (one of the suggestions or your own) goes to **Actions** and waits for your approval; approved, it is
  typed into that chat, found by its name in the chat list, and sent.
- The chat-list selectors follow WhatsApp Web's accessible names and are tested against a stand-in page. They are
  not yet checked against the real WhatsApp Web, which changes its page now and then; a list it cannot read says so.

## Phase 4 — the morning brief (done, 4.1)
- `electron/morning-brief.cjs`. **Your day**, at the top of Home's "At a glance": today's and tomorrow's dates,
  people waiting (mail and WhatsApp), bills due this week and overdue, to-dos, follow-ups, messages waiting in
  Actions, things to check on this PC, and business limits. Built from the stores: no model, nothing online,
  instant and the same each time. Each line opens where it is about.
- **Read it to me** reads it with the local voice. **Tell me when it is ready** sends one Windows notification a day
  at the time you choose (from that time on, so a PC switched on later still gets it).

- **WhatsApp in the menu** (4.1 beta 5; it replaced the Set up WhatsApp dialog and its switches): press it and, if
  this computer is not signed in, WhatsApp Web opens on the Browser page with the code and the phone steps. Overwatch
  sees the sign-in by itself, reads the chat list and shows it in Today. **Forget what was read…** removes the
  summaries; signing the computer out is done on the phone.

## Phase 5 — the documents brain (done, 4.1)
- `electron/doc-brain.cjs` and `doc-brain.db`. Sources: folders the owner chooses (read every 30 minutes, newest
  first, 40 a run) and documents attached to mail the mail brain reads (not of a possible scam). Deduplicated by
  content (sha1), so a moved or copied file is never read again.
- Each document read once: kind, issuer, addressee, number, date, total, due date, paid, summary, other dates. Code
  keeps only what is written in the document (totals, numbers, dates), fixes day-first dates, works out "30 days",
  decides who pays from the owner's business name, counts an invoice number once per sender and the newest
  statement of an account only, and compares the bank account with the sender's last invoice (hash + last four).
- Documents → Read for you, the morning brief, Today (a link, and a bill not shown twice), Ask (Paperwork desk) and a
  CSV export read the store.
- Real models (llama3.1:8b, qwen3:8b) on six made-up documents: kinds, parties, totals, due dates and who pays right;
  a receipt date read month first and a contract end read as a due date were fixed in code.

## Phase 7 — Ask over WhatsApp (done, 4.1)
- Ask's WhatsApp desk finds a chat by who wrote, what it said and what it asked.

## Phase 8 — chase what you are owed (done, 4.1)
- **Chase…** on an invoice someone owes you: the email writer words a reminder from the stored facts; code checks the
  amount and number and refuses other amounts; the address comes from the mail brain; it goes to Actions.

## Phase 9 — Your week (done, 4.1)
- `morning-brief.composeWeek`: money paid and received (from when you ticked it), what you dealt with, what is
  slipping, and the week ahead, from the stores (the brains now keep when things were done). Optional weekly
  notification.

## Next
6. **Local video** (left over from PLAN-4): waits on the owner's go-ahead to download a test model.
- WhatsApp reading still needs a check against the real WhatsApp Web, with the owner signed in.
