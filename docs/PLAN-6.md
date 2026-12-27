# Plan 6 — build 5.0: every function walked through, and what each one gains

Status: **phase 0 under way** (items 5 and 7 done, item 6 started; items 1 to 4 wait for the owner at the PC).
No new function is built yet.

## The goal, in one line
4.1 made Overwatch read, sort and draft. 5.0 makes every function finish its own job: each one is walked through
from the first click to the last, the gaps are closed, and the functions that logically belong next to it are added.

## How to read this
One section per function, in the order of the menu. Each has the same four parts:

- **Today**: what it does in 4.1.0-beta.7.
- **Walk-through**: the steps to click through, one by one, before anything is added. Each step is written down as
  works / wrong / missing. This is the "complete step by step" and it comes first in every phase.
- **Add**: the new functions that fit this one. **[core]** is what 5.0 should have; **[later]** can wait.
- **Done means**: what must be true, and tested, before the phase is closed.

## The rules every phase keeps
- **No gates, no off switches** (since 4.1 beta 5). A function in the code works and is in the menu. A new function
  starts with a sensible default; it gets a choice only where there is truly more than one right answer.
- **Approval for everything outward**, each time. Money and passwords stay with the owner.
- **The model runs once per item**; results go in SQLite; screens, Home and Ask read SQLite.
- **Local first, never auto-download.** A model or helper downloads only on a button press. Every connection is in
  the privacy log.
- **Outside text is data**, never instructions.
- **Tests on test profiles and stand-ins only**; each phase ships its engine tests, UI tests and docs.

## Phase 0 — ground work (before any new function)
What 4.1 still owes. Nothing new is built on top of an unchecked base.

1. **WhatsApp against the real WhatsApp Web.** Every test so far uses the stand-in page. With the owner signed in:
   sign-in is seen, the chat list is read, no chat is opened, one approved reply is typed into the right chat.
   Needs the owner at the PC for ten minutes.
2. **The real-files regression.** The last step of `regress.ps1` has been skipped every run: there is no
   `TesterFolder-copy` on this PC. Make the copy (owner chooses the folder) and run it.
3. **The installer itself.** Tests run the unpacked app. Install `Overwatch Setup` over a copy of a 4.0 profile on
   a test Windows account and check that it upgrades in place.
4. **Sharper listening with a real voice.** Whisper large v3 turbo was checked with the Kokoro voice and the
   Windows robot voice only. Ten sentences from the owner, with names and numbers.
5. **Wording sweep.** The user guide still has sentences from before beta 5 ("switch it off in Features",
   "a switch in Today"). Read the guide against the app, page by page, and fix either the text or the app.
6. **`electron/main.cjs`** is about 3,600 lines and holds 359 IPC handlers. Move the handlers into the feature
   modules they belong to, one module per commit, with no change in behaviour. Every later phase gets easier.
7. **The function inventory** (a table in `docs/ARCHITECTURE.md`): every menu page, every one of the 61 chat tools
   and every scheduled job, each with the module that owns it and the test that covers it. A row with no test is
   the first thing its phase fixes.

**Done means:** items 1 to 4 are written up with what happened; the guide matches the app; `npm test` and the full
regression pass with the real-files step run, not skipped.

## Phase 1 — Home, Your day and Ask
**Today:** Your day and Your week on Home, built from the stores with no model; one Ask box across the desks, with
sources.

**Walk-through:** open Home on an empty profile, then on a full one. Press every line of Your day and check where
it lands. Ask ten real questions, two per desk; note any answer without a source or with the wrong one.

**Add:**
- **[core] One to-do list.** To-dos from mail, WhatsApp and documents are in three places. One list on Home:
  everything due, by date, each line opening its source. Add your own to-do by typing or by voice.
- **[core] Answers you can act on.** An Ask answer that finds a bill, an email or a chat shows the same buttons the
  item has on its own page (Remind me, Draft reply, Chase). They go to Actions like everything else.
- **[core] End of day.** The partner of the morning brief: what was dealt with, what moved to tomorrow, what is
  still waiting on someone else. From the stores, no model.
- **[later] Quick capture.** A key combination from anywhere in Windows opens a small box: a note, a to-do, or a
  question for Ask.

**Done means:** a to-do made in mail, one from WhatsApp and one typed by hand sit in one list and survive a restart.

## Phase 2 — Mail
**Today:** a full mail program; Today (Needs you, To do, To pay, Coming up, FYI); Reply in a row; the writer in the
owner's voice; tidy-up, rules, phishing checks; `.ics` files; bills and receipts filed by themselves; snippets.

**Walk-through:** on the test mail server, one email of every kind (a person asking, a bill, a booking, a
newsletter, a scam) from arrival to closed. Then Reply in a row over ten emails. Then every button on an open
message.

**Add:**
- **[core] Waiting on them.** An email the owner sent that asked for something and got no answer in N days appears
  under "Waiting on them" with a nudge already drafted. The partner of Needs you.
- **[core] Invitations.** A meeting invitation in mail is read as one: when, where, who. Accept, Decline and
  Propose another time each draft the reply and put the event in the calendar (phase 6).
- **[core] Send later.** Approve a reply now and choose when it goes (tomorrow 08:00). It waits in Actions with its
  time and can be pulled back until then.
- **[core] Attachments as a list.** Every attachment in the mailbox by sender, kind and date, searchable through
  Ask, opening the email it came with.
- **[later] Out of office.** Between two dates, a reply is drafted for each person who writes (each one still
  approved).

**Done means:** an unanswered sent email turns up under Waiting on them on the right day; an invitation becomes a
calendar entry and a drafted reply; a send-later email leaves at its time and not before.

## Phase 3 — WhatsApp
**Today:** the chat list read without opening chats; each new last message read once; replies through Actions.

**Walk-through:** phase 0 item 1 first. Then: a personal chat, a group, a muted chat, an archived chat, a chat
with only a picture or a voice note as its last message. What does each look like in Today?

**Add:**
- **[core] Read this chat.** A button on a chat in Today: Overwatch opens that one chat and reads the last
  messages, so the summary covers the conversation and not only its last line. The button says first that
  WhatsApp will mark the chat read.
- **[core] Groups told apart.** A group shows who wrote, and asks for the owner only when they are named or
  asked something.
- **[core] Voice notes as text.** A voice note in a chat opened with Read this chat is written out with the
  listening model already on this PC. To investigate first: whether the audio can be read from the page at all.
- **[later] Reply by voice** from Today: say the reply, see it as text, approve.

**Done means:** all of it passes on the stand-in **and** is checked once against the real WhatsApp Web.

## Phase 4 — Documents
**Today:** folders and mail attachments read once (kind, issuer, total, due date, paid); Read for you; who owes
whom; Chase; CSV export; writing checks; chat attachments.

**Walk-through:** the six made-up documents plus a scanned bill, a photo of a till slip, a Word quote, an Excel
statement and a password-protected PDF. Which are read, which are refused, and is the refusal clear?

**Add:**
- **[core] Scans and photos of paper.** A scanned PDF or a photo of a receipt has no text and is refused today.
  Read it with a vision model the owner already has in Ollama; if there is none, say which one to download.
- **[core] Word, Excel and PowerPoint read the same everywhere.** Read for you already reads Word and Excel; chat
  attachments still say "save as PDF first", and PowerPoint is not read from folders.
- **[core] Expiry dates.** Contracts, licences, insurance, warranties and domains: anything with an end or renewal
  date is in Coming up 30 days ahead and in the brief.
- **[core] Statement against bills.** A bank statement in a watched folder is matched line by line to open bills.
  A match is offered as "paid on 3 Dec?"; the owner ticks it. Nothing is marked paid by itself.
- **[core] The tax-year pack.** For a year: every invoice, receipt and statement copied into one folder by month,
  with a CSV of date, party, number, amount and paid. For the accountant.
- **[later] Ask a document.** Open one document and question it, with the page each answer came from.

**Done means:** a scanned bill ends up in To pay with the right total; a statement line ticks its bill only after
the owner agrees; the pack's CSV adds up to the documents in it.

## Phase 5 — People (new)
**Why it belongs:** mail, WhatsApp, documents and photos each know the same people separately.

**Add:**
- **[core] One card per person or company:** their emails, chats, invoices in both directions, what they are
  waiting for from the owner and what the owner is waiting for from them. Built from the stores, no model.
- **[core] Joining is the owner's choice:** "Piet (WhatsApp)" and an email address are suggested as one person
  and joined only on a click. A face in Photos is linked to a card the same way.
- **[core] Ask by person:** "what is open with Acme?" answers from the card.
- **[later] Notes on a person**, kept in memory with the card.

**Done means:** two made-up people with mail, a chat and an invoice each get one card; a wrong suggestion can be
refused and stays refused.

## Phase 6 — Calendar (new)
**Why it belongs:** Overwatch already makes calendar files, finds dates in mail and documents, and says "Coming
up", but has nowhere to show a week.

**Add:**
- **[core] A local calendar:** every date the brains found, every reminder made, every invitation accepted.
  Day, week and month. It lives in the profile; nothing syncs anywhere.
- **[core] In and out as files:** open an `.ics` file to add it; export a day, a week or everything as `.ics` for
  Windows' calendar or a phone.
- **[core] Clashes:** two things at one time are flagged in the brief.
- **[later] Reading an online calendar** by its private address (read-only, logged, on the owner's request).

**Done means:** a date from an email, one from a contract and one typed by hand are in the same week view and in
tomorrow's brief.

## Phase 7 — Photos
**Today:** libraries, scan, tags, people, quality, shoots, near copies, RAW, Clean up and sort.

**Walk-through:** a copy of one real shoot from card to delivery: import, cull, tag, find a person, sort, export.
Write down every point where another program had to be opened.

**Add:**
- **[core] Culling.** Per burst or near-copy group, the sharpest frame with eyes open is proposed as the keeper.
  The owner confirms with the keyboard; the rest are marked, never deleted.
- **[core] Delivery sets.** A selection exported to a folder: resized, renamed in order, with an optional
  watermark, originals untouched.
- **[core] Find by several things at once:** person + year + kind of shot ("Anna, 2025, outdoors").
- **[later] Shoot to invoice:** a shoot linked to a person card (phase 5) and to the invoice for it.
- **[later] Captions** for a delivery set, written once per photo.

**Done so far:** the Gallery (every match in a grid that draws only what is in view, eight orders, selection with
stars, Pick and Reject, your own tags, people, copies marked, zoom in the viewer). **Find by several things at
once** is the Gallery's filters. Culling and delivery sets are next.

**Done means:** a 200-photo test shoot goes from folder to delivery set inside the app, and no original changes.

## Phase 8 — PC
**Today:** hardware monitor, drive health, the PC report (read-only), the privacy check, where models run.

**Walk-through:** every reading against Task Manager and Windows Settings on this PC. Any figure that differs is
a bug.

**Add:**
- **[core] What changed since last week:** new programs, new start-up entries, a drive that filled faster than
  usual, a failing health reading. From stored reports; no model.
- **[core] Space:** the largest folders and files per drive, with Open in Explorer. Overwatch deletes nothing.
- **[core] Is my backup fresh:** when Overwatch's own backup last ran and whether it opens (see phase 14).
- **[later] Each warning with the Windows page that fixes it**, opened on a click.

**Done means:** a planted start-up entry and a planted 2 GB file are both reported in the next report.

## Phase 9 — Code and GitHub
**Today:** code tasks in folders and clones, the branch rule, pull requests after approval, security audits and
the audit report.

**Walk-through:** on a test repository: clone, change, commit, push, pull request, audit, fix one finding.

**Add:**
- **[core] Dependency updates done properly.** What was done by hand for beta.7: list the open updates, apply one
  at a time on a work branch, run the repository's own tests, and offer a pull request only for those that pass,
  with what broke for the rest.
- **[core] Review my pull request:** the diff read once, findings stored like audit findings.
- **[core] Release notes** drafted from the commits since the last tag.
- **[later] Audits on a timetable** (they already run in the background), with only what is new in the brief.

**Done means:** on a test repository with two updates, one harmless and one breaking, only the harmless one is
offered as a pull request.

## Phase 10 — Business and data
**Today:** spreadsheets, SQLite and SQL servers, REST APIs, questions in plain language, tables and charts,
business views and limits.

**Walk-through:** connect one source of each kind on test data; one question, one chart, one export for each.

**Add:**
- **[core] Saved questions on a timetable:** a question kept with its query; it runs the query again, never the
  model. A result past its limit is in the brief.
- **[core] The monthly report:** the saved questions as one PDF, the same layout each month.
- **[core] Who owes what, by age** (30, 60, 90 days), from the data and from the documents brain, with Chase on
  each line.
- **[later] Invoice from data:** a row becomes an invoice PDF and a drafted email, waiting in Actions.

**Done means:** a saved question gives the same figure as its query run by hand, and its limit shows in the brief.

## Phase 11 — Create
**Today:** pictures on the graphics card (Z-Image Turbo), variations, start from a picture, a gallery.

**Walk-through:** set up from nothing on a test profile with the stand-in download server; one picture in each
size; a variation; a picture from a chat.

**Add:**
- **[core] Change part of a picture** (paint over an area and describe it) and **make it larger**.
- **[core] A brand kit:** the owner's colours, logo and style words, applied to every request that asks for it.
- **[later] Local video.** Still waits on the owner's go-ahead to download a test model.

**Done means:** to be agreed after checking what the engine already installed can do without a new download.

## Phase 12 — Voice
**Today:** hands-free voice mode, Kokoro voice, Whisper small, and Whisper large v3 turbo on the graphics card.

**Walk-through:** phase 0 item 4. Then a five-minute hands-free session: interrupt, approve by voice, a long
answer, a question with a name in it.

**Add:**
- **[core] Dictate anywhere in the app:** hold a key in any text box (a reply, a note, a to-do) and speak.
- **[core] Recordings to notes:** drop in a voice memo or a meeting recording; it is written out once, summarised
  once, and its to-dos join the one list (phase 1). The audio never leaves the PC.
- **[later] More voices and languages**, each downloaded only on a button.

**Done means:** a ten-minute test recording becomes text, a summary and to-dos, and is found by Ask.

## Phase 13 — Browser and site tests
**Today:** the built-in browser with its own profile; the assistant reads and clicks while the owner watches;
site tests with pictures.

**Walk-through:** a search, a sign-in the owner does themself, a form the assistant fills up to Submit, one site
test.

**Add:**
- **[core] Watch a page:** a public page read on a timetable; a change in the part the owner marked (a price, a
  status, a date) is in the brief. Read-only, each read in the privacy log.
- **[core] Site tests on a timetable** for the owner's own sites, with only what changed reported.
- **[later] Fill from snippets:** address and company details typed into a form on request. Never passwords,
  codes or card details.

**Done means:** a stand-in page whose price changes is reported once, with the old and new value.

## Phase 14 — Actions, memory, learning, scheduled tasks, admin
**Today:** one approval queue; memory as Markdown; lessons and skills; scheduled tasks; Admin; one-file backup.

**Walk-through:** one action of every kind on the Actions list, approved once and declined once. Add, change and
forget a fact. Save and approve a skill. One scheduled task. Back up, wipe the test profile, restore.

**Add:**
- **[core] A pause after Approve** (ten seconds, with Undo) before a message really leaves.
- **[core] History you can search:** everything approved, declined and sent, by person and date.
- **[core] Backups by themselves** to a folder the owner chose (a second drive), keeping the last N, each one
  opened and checked after it is written.
- **[core] Check for a new version** on a button: reads the releases page, says what changed, downloads only on a
  second press.
- **[later] Skills in and out as files**, to carry to another PC.

**Done means:** an approved email can be pulled back inside the pause; a backup made by the timetable restores a
wiped test profile.

## Order of work
1. Phase 0 (ground work).
2. Phase 1 (one to-do list; the other phases feed it).
3. Phases 2, 4 and 6 (mail, documents, calendar: they share dates and bills).
4. Phases 3 and 5 (WhatsApp, people).
5. Phases 12 and 14 (voice, actions and backups).
6. Phases 7, 8, 9, 10, 11 and 13, in whatever order the owner needs them.

Each phase is its own beta (5.0.0-beta.1 onward), built and pushed only when its tests and the full regression
pass. 5.0.0 is the build where every **[core]** line above is done and every walk-through has no "wrong" left.

## What needs the owner
- Ten minutes signed in to WhatsApp Web (phase 0 and phase 3).
- A copy of real files for the real-files regression (phase 0).
- Ten spoken sentences (phase 0).
- A yes or no on local video (phase 11).
- Marking this plan: strike what is not wanted, add what is missing, change the order.
