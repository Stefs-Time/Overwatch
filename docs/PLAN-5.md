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
- **Local first.** Nothing leaves the PC unless the owner switches a connector on.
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

## Next phases (to agree with the owner)
2. **Mail, part 2**:
   - add dates to the calendar (an .ics file the owner opens);
   - save attachments (invoices, statements) to a folder by rule;
   - saved snippets;
   - a Windows notification for urgent mail;
   - "unsubscribe from newsletters you never open", which the owner approves.
3. **One morning brief**: mail, follow-ups, PC warnings, business limits and the day's dates on one screen, read
   from the stores, and optionally read aloud.
4. **WhatsApp brain**: the same pattern as mail, for WhatsApp Web chats (summary, to-dos, quick replies). Sending
   still goes through the action queue.
5. **Documents brain**: PDFs and attachments read once. Invoice amounts, due dates and parties feed To pay and
   Business.
6. **Local video** (left over from PLAN-4): waits on the owner's go-ahead to download a test model.
