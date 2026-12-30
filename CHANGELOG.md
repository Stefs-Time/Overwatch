# Changelog

What changed in each version, newest first. The detailed history before 3.12 is kept in the project owner's
working notes and is not part of this repository.

## Unreleased

- **4.1.0-beta.10: faults found by reading the code again**, each with a test.
  - **Backups with pictures of your own work again.** Pictures are kept in a folder per month, but the check looked for
    them outside those folders, so every backup was refused as incomplete. A restore now also brings the pictures
    back, and clearing the pictures really removes the files.
  - **An approved WhatsApp message no longer goes out together with a draft.** If something is already typed in that
    chat, the send stops and says so.
  - **Reading a database is checked more strictly.** A text with `--` in it could hide a second command, one that
    changes data, from the read-only check.
  - Actions: a waiting message no longer disappears when many newer ones arrive, a damaged list is put aside instead
    of being emptied, and an item cannot be edited while it is being sent.
  - Mail: emails after the newest 60 are read too. WhatsApp: a message that arrives while an older one of the same
    chat is being read is no longer skipped.
  - **Photos: moves and clean-ups can always be undone.** The list of what was moved is written while it runs, so
    closing the app half-way no longer loses it; an undo you stop, or one that could not put every file back, can be
    carried on. Undoing a copy run keeps a copy you have worked on, or the only one left. A duplicate set aside never
    replaces one that is already there.
  - The daily limit on sent emails starts again at midnight here, not at 02:00. A web page or document with an
    impossible character code opens.
  - **The tests can no longer reach your own profile.** Twenty-six interface tests did not check which profile they ran on,
    and several clear mail accounts, tasks and memory first. Each now stops on anything but a test profile. Clearing the
    test profile no longer follows a link to your own voice models.
  - **`npm test` needs no internet** and says SKIP, with the reason, for what a computer cannot check. Several tests that
    could not fail, or that ended "well" after a failure, are put right.
  - The install kit checks that a downloaded Ollama installer is signed by Ollama before running it. Releases can only
    be drafted from a `release/` branch. The user guide and the test guide were read against the app and corrected.
- **4.1.0-beta.9: beta.8 brought together with the Gallery, Follow up, Instagram and Facebook**, and the fix for WhatsApp
  sends that timed out, which was not in the beta.8 draft. Everything new since beta.8 is in the next entries.
- **Follow up: one list across mail and WhatsApp.** New card on Home.
  - **Who is waiting on you, what waits for your approval, and what you sent with no answer yet**, in one list:
    mail and WhatsApp chats that need your answer, replies waiting in Actions, and mail follow-ups that are due.
    A send that failed and anything urgent come first, then the longest wait. Chips show one channel at a time; a
    row opens the place where you deal with it. Made from the stores: no model is asked, nothing goes online.
  - The list takes Instagram and Facebook rows too, each with its account (see the next entry).
- **Instagram and Facebook, through Meta's own connection.** New in the menu: **Instagram & Facebook**.
  - **For your Instagram professional account and your Facebook Page**, through Meta's official API, never by
    reading their web pages and never with your password. A personal Facebook profile cannot be connected (Meta
    allows no program to); a personal Instagram account works after switching it to Creator.
  - **Connect** shows the steps and takes the access token you make at Meta. The token is checked with Meta, then
    stored encrypted by Windows; a wrong one is refused in the dialog. An Instagram token (60 days) is renewed by
    itself.
  - **Mail → Today** shows who is waiting for your answer on both, most urgent first, read once by the local model
    like WhatsApp. **Home → Follow up** lists them with mail and WhatsApp.
  - **Replies go through Actions** and are sent only when you approve. Meta's rules are kept: a reply only within
    24 hours of their message (said plainly when it has passed), 1,000 characters at most.
  - **Guide:** `docs/META-SETUP.md`, step by step, with what to do for each error.
  - **Not yet run with a real account.** Built from Meta's documentation of 26 December 2026 and tested against a
    stand-in (`tests/meta-test-server.cjs`); new `tests/engine/meta.cjs` and `tests/ui/social.mjs`.
  - Actions no longer shows a chat's name twice ("Piet (Piet)").
  - **Fixed: a WhatsApp chat was marked "replied" as soon as the reply was put in Actions.** A reply you then
    rejected, or that failed to send, left the chat silently closed. A waiting reply is now "queued": the chat shows
    as waiting for your approval (Today and Follow up), goes back to waiting for your answer if you reject the
    reply, and is "replied" only once it was really sent.
  - Tests: new `tests/engine/follow-up.cjs`; `tests/engine/wa-brain.cjs` and `tests/ui/wa-brief.mjs` cover the
    queued, rejected and sent states and the card on Home.
- **Photos → Gallery (PLAN-6, phase 7, first part).** The **Find & sort** tab is now **Gallery**.
  - **Every photo that matches, not the first 300**, in rows of even height. Only the rows on screen are drawn, so
    a library of tens of thousands scrolls like a small one (tested with 20,000).
  - **Order by** date taken, file name, folder, your stars, score, sharpness, file size or picture size, either
    way round. By date the months have headings; by folder the folders do. Three thumbnail sizes.
  - **Select several** (the tick, Ctrl-click, Shift-click for a range, Ctrl+A) and the bar rates them, marks them
    Pick or Reject, tags them or names who is in them. Arrow keys move, Space selects, Enter opens.
  - **Your own tags.** Free words you put on photos yourself, kept apart from what a model wrote, so tagging again
    never overwrites them. Filter by them, find them with Words, and they go into the XMP sidecar keywords.
  - **Copies in view.** A photo with exact or near copies carries a badge that opens Duplicates, and **Only photos
    with copies** shows just those.
  - **The viewer** zooms (wheel, double click, + and −; drag to move) and shows and edits a photo's own tags.
  - **Filters** fold away so the photos come first, apply as you type, and start empty in another library.
  - No new dependency: the grid is 40 lines of row maths and the existing viewer already had the keys and ratings
    a library viewer would not have brought. New `photo-gallery.js`; the listing is `photos.gallery` in
    `electron/photos.cjs`, with its three channels registered by the module (`registerIpc`).
  - Tests: `tests/engine/photos.cjs` (order, copies, your tags, sidecar) and the new `tests/ui/photo-gallery.mjs`.
- **4.1.0-beta.8: an installer anyone can download, zipped.** Everything below that is not under an older version.
  - **Release workflow** (`.github/workflows/release.yml`): a `release/<version>` branch builds the installer and the
    install kit on a clean Windows PC, installs it from the zip, runs interface checks on the installed app, and
    leaves the files with their checksums on a draft release for a person to publish.
  - **Mail → Today, Mail → Triage and PC → PC report: the row with the buttons was squeezed to a thin line**, so Read
    new mail now, how often to check and the folder for bills could not be reached. It borrowed the 4-pixel height of
    the small meters on Home (`.mt-bar`); that style now applies to those meters only.
  - **Approve and send, Read now and similar buttons** showed as plain grey Windows buttons. They have the app's look.
  - **PC → System monitor on a PC without a graphics card it can read** says so in plain words, instead of naming
    only one maker.
  - **Adult themes are off by default**, because anyone can download the app. The setting is still in Settings →
    General, and a choice saved before is kept.
  - **Two engine tests (asks, search) end the way the others do**, once Electron has started. Ending earlier could
    crash Electron on Windows after every check had passed.
  - **The install kit carries `LICENSE.txt` and `NOTICE.txt`**, and the app carries `LICENSE`.
  - **NOTICE names eSpeak NG** (GPL-3.0-or-later), which comes with the natural voice, with its licence text.
- **Towards 5.0: ground work (PLAN-6, phase 0).** No new functions yet.
  - **`docs/PLAN-6.md`**: the plan for 5.0. Every function is walked through step by step, then gains the functions
    that belong with it.
  - **`docs/FUNCTIONS.md`**, written by `npm run inventory`: every menu page, chat tool, background job and IPC
    group, with the tests that name it. `npm run check` fails when it is out of date.
  - **Left-over gate code removed from `main.cjs`**: 64 checks that had been always true since beta 5, the helpers
    behind them, and the text that told the model a function "is switched off". The Actions queue lost its unused
    "sending is switched off" check.
  - **IPC handlers start moving out of `main.cjs`**: memory, learning, faces and voice (39 channels) now sit in
    their own modules (`registerIpc`). New `tests/engine/ipc.cjs`: every channel the page calls has exactly one
    handler, and the moved groups answer.
- **The last off switches are gone.** These functions are now always on, with nothing to untick:
  - Mail → Today: **Read new mail with the local model** and **Tell me about urgent mail**.
  - Settings → Features: **Listen button under answers**, **Search documents by meaning** and **Remember things
    about me** (a fact is still saved only when you press Save).
  - Documents → Read for you: **Also read documents attached to my email**.
  - Mail account → brand voice: **Brand check by Brand Guardian** and "the assistant's emails go through this
    writer too".
  - Learning: **Switch off** on a skill. A skill is approved, edited or deleted; one that was switched off waits
    for your approval again.
  An "off" saved by an older version is ignored.
- **Fixed: WhatsApp messages not sending ("WhatsApp Web did not open the chat in time").** Two causes, both seen in
  the app's own log:
  - WhatsApp Web works in one window at a time. Every send opened its own tab, so with a WhatsApp tab already open,
    or two messages approved together, or the chat list being read, one tab was told "WhatsApp is open in another
    window" and the send waited for nothing. Now there is one WhatsApp tab: a tab you have open is used and left
    open, sends and chat-list reads take turns, and "Use here" is pressed if WhatsApp still asks.
  - A number typed the local way (078 123 4567) has no country code, and WhatsApp refuses it. It now gets the
    country code of the country this PC is set to, also for messages already waiting in Actions. A number WhatsApp
    does not know is reported as that, with the number.
  - The user guide no longer lists "models switched off", which has no control.

- **4.1.0-beta.7: the last two dependency updates from GitHub.**
  - **PDF.js 4 → 6** (reading PDFs): two small changes in `electron/pdf.cjs` to match it (folder addresses with
    forward slashes; a PDF is closed through its loading task).
  - **Transformers.js 3 → 4** (voice): the workers and the face reader now take the ONNX runtime files from
    `onnxruntime-web`, where version 4 keeps them. Kokoro uses the same copy (an `overrides` entry in
    `package.json`), so the installer does not carry a second one. Kokoro, Whisper small and Whisper large v3 turbo
    on the graphics card were checked again.
  - Nodemailer 10.6.7, PapaParse 5.7.2 and the `actions/checkout@v7` step were already in.

- **4.1.0-beta.6: sharper listening for voice (Whisper large v3 turbo).**
  - **Voice → settings → Sharper listening → Download** (also Admin → Models): Whisper large v3 turbo, the most
    accurate Whisper that still answers at once. It gets names, numbers and accents right far more often than
    Whisper small. It runs on the graphics card; the download is about 1.6 GB, once, only when you press the button.
  - **Checked on your PC before it is used**: after the download the Kokoro voice says a sentence and the new model
    must write it back. If your graphics card gets it wrong, Whisper small carries on and the page says so, with
    Check again. If the graphics-card model stops working in the middle of a conversation, what you said is heard
    again by Whisper small.
  - Nothing to choose: when it is downloaded and passed its check, it is the one that hears you.
  - **Tests**: the regression printed "0 failed" for a suite that stopped part-way (Admin stopped after 6 of its
    checks on a test of the removed on/off buttons). It says STOPPED EARLY now, and that Admin test is fixed.
    New `tests/engine/voice.cjs`.
  - **A fact added in Settings → Memory could vanish** (and learned rules the same way): the page asked for the list
    while the file was still being written, read it half-empty, and the next save wrote that over the file. It showed
    up on Electron 45. The file is now written in one go.
  - **Electron 45** (from the dependency updates on GitHub): the whole regression was run again on it. A site-test
    step that sometimes got no picture now tries twice.
- **4.1.0-beta.5: every gate and off switch is gone. A feature that is in the app works.** The owner asked for this
  after pressing Approve on a WhatsApp message and being told to "open the Browser page", which was not in the menu.
  - **Browser, WhatsApp, Learning and Tidy up are in the menu.** Before, Browser and Learning were reached only
    through Settings → Functions → Open.
  - **WhatsApp**: press it in the menu. Not signed in: WhatsApp Web opens with the code to scan and the phone steps.
    Signed in: your chat list, read for you, in Mail → Today. Approving a WhatsApp message while not signed in opens
    the sign-in by itself. The setup dialog, the Read and Send switches and Turn off… are gone; **Forget what was
    read…** stays. The chat list is read every 30 minutes unless you choose otherwise in Today.
  - **No privacy modes.** Strict offline, Local network and Connectors allowed are gone; nothing needs "Connectors
    allowed" any more. Every connection is still written to the privacy log (the button in the top bar opens it).
    GitHub calls still go only to GitHub, and the vulnerability lookup only to osv.dev.
  - **No switches in Settings → Actions.** Every outside action is available. It is now a list that says which ones
    ask each time and which are logged. Switch everything off is gone.
  - **No on/off for the parts of the app**: the list in Settings → Functions and On / While in use / Off in Admin are
    gone. Every part is on.
  - **API connections** have no Allow changes tick; a hosted photo-tagging service is in use as soon as you add it;
    cloud ("-cloud") Ollama models can be chosen.
  - **"Offer every function in every chat"** has no tick either: the assistant is always offered every tool, best
    fit first. Because of that, Auto picks a model that can use tools for an everyday question too.
  - **Fixed while testing this**: asking the assistant to read a web page, or to use the browser, stopped with
    "privacy.getMode is not a function" (a leftover of the removed modes).
  - **What stays, because it is not a switch:** anything that leaves the app (a message, an email, a change, a click
    that sends) still shows you exactly what will happen and waits for your approval, and typing passwords or moving
    money is always yours.
- **4.1.0-beta.4: found by reading the app's own error log and by making the interface tests run again.**
  - **Photos → People failed with "no such table: people"** on a library whose Shoots tab had never been opened:
    People read a table that only Shoots made. People makes it itself now (`tests/engine/faces.cjs`).
  - **A model download that stopped with "remove …-partial-0: The system cannot find the file specified"**: after a
    stopped download, Ollama can fail once or twice clearing a leftover piece. Overwatch now tries again by itself
    (up to three times); if it still fails it says what to do (quit Ollama, start it, press Download) instead of
    showing Ollama's message.
  - **Copy buttons that said "Copied" without copying**: Copy errors (Admin), Copy caption (Photos → Shoots) and Copy
    in Check a document used the browser clipboard, which refuses when the window is not in front. They use the
    system clipboard now, like every other Copy button, and say so if copying fails.
  - **Home → Your day**: in a narrow window the heading with "Your week" and "Read it to me" ran out of its card. It
    wraps now.
  - **Tests in a folder with a space in its name** ("E:\My Work\…"): the stand-in Ollama did not start, so most
    interface suites ran no checks and the regression still printed "0 failed". The stand-in starts from a relative
    path; `restart-mock.ps1` stops with a message when the stand-in does not answer; `regress.ps1` marks a suite
    that ran nothing; `photos-cleanup.mjs` finds its pictures in such a folder.
- **Mail → Today: your mail, read for you** (PLAN-5 phase 1, `docs/PLAN-5.md`):
  - Each new email from a person, and each bill or booking, is read **once** by the strongest local model that
    fits. What it found is kept in `mail-brain.db`:
    - a one-line summary, the kind of mail, whether you need to reply, and how urgent it is;
    - to-dos with due dates, amounts to pay, and dates;
    - up to three short replies you might send.
  - Newsletters, spam and plain notices are sorted from their headers alone and never reach the model.
  - **Today**, Mail's first tab, has **Needs you** (urgent first; one-click replies that the email writer puts in
    your voice), **To do**, **To pay** (tick when paid), **Coming up** and **FYI**. Each email has
    **Conversation**, **Tomorrow** and **Done**.
  - **Reply in a row** goes through every email that needs you, with a draft ready for each. It sends only when you
    press Send, and Windows still confirms.
  - Home shows "N emails need you" and bills due. An open message shows "In short". Ask finds mail by what it asks
    of you.
  - New mail is checked when you open Mail, or every 15, 30 or 60 minutes if you choose. Reading with the model can
    be switched off.
  - A card that repeats an instruction planted in the email is not kept: it says to read that email yourself.
  - An email asking for a password, PIN, one-time code or bank details is marked **Possible scam**, with no to-do
    and no reply. Mail from a no-reply or billing address never "needs a reply". A payment is not listed again as a
    task or a date. Dates in summaries and replies read the way people say them ("Sunday 20 December"). Checked
    with llama3.1:8b and qwen3:8b as well as the mock.
- **Mail, part 2** (PLAN-5 phase 2):
  - **Add to calendar** on dates and **Remind me** on bills and to-dos: an `.ics` file that Windows opens in your
    calendar app (a bill: all day, with the amount, and a reminder the evening before).
  - **Bills and receipts filed by themselves**: choose a folder in Today, and the PDFs and pictures attached to bills
    and receipts are saved there, a folder per month. Files that can run code are never saved; saved files are
    marked as downloaded.
  - **Save…** on an open message saves its attachments to a folder you pick.
  - **Snippets** in Write: save text you reuse and insert it where the cursor is.
  - **A Windows notification** for urgent mail that needs you (a switch in Today); clicking it opens Mail → Today.
  - Tidy up names **newsletters you never open** and lists them first.
- **WhatsApp in Today** (PLAN-5 phase 3): with the new **Read WhatsApp** switch (Settings → Actions, off by
  default), Overwatch reads your chat list in WhatsApp Web without opening chats (nothing is marked read). Each new
  message is summed up once by the local model, with to-dos and short replies; scams and planted instructions are
  caught as in mail. A reply waits in Actions and, approved, goes to that chat by its name. Urgent chats can
  notify you. Checked against a stand-in WhatsApp Web; the selectors are not yet checked against the real one.
- **Your day on Home** (PLAN-5 phase 4): the morning brief: today's and tomorrow's dates, people waiting (mail and
  WhatsApp), bills, to-dos, follow-ups, Actions waiting, PC warnings and business limits, from what Overwatch already
  knows (no model). **Read it to me**, and an optional daily notification at the time you choose.
- **WhatsApp: Sign in to WhatsApp, always in reach** (fixes 4.1.0-beta.2). With Read WhatsApp already switched on
  but this computer never signed in, Today only offered "Read WhatsApp now" and a small link, Home said "On", and
  the error pointed to a button that was not there, so there was no way to the QR code. Now Overwatch remembers
  whether it has seen you signed in. Until it has, Today shows **Sign in to WhatsApp** with the phone steps,
  Home says **Sign in**, and a read that finds you signed out opens the code itself. Checked against the real
  WhatsApp Web sign-in page.
- **Chase…** on an invoice someone owes you (Documents → Owed to you): the local email writer drafts a friendly,
  second or final reminder in your voice from the stored invoice (number, amount, dates). Code checks the amount and
  number are there and that no other amount is; the address is found in your mail. It waits in Actions for your
  approval, and the row says how many reminders were prepared.
- **Your week** (Home → Your day → Your week): the last seven days and the next seven, from the stores: money paid
  and received, what you dealt with, what is slipping (people waiting more than three days, overdue to-dos and
  bills), and what is coming. Read it to me, and an optional notification on Friday, Sunday or Monday.
- **Set up WhatsApp**: a guided setup from Mail → Today or Home's connected card. It says what is read and what is
  not, lets you choose sending and how often, opens WhatsApp Web, tells you what to press on your phone, sees when you
  are signed in, reads the chat list and goes to Today. **Turn off…** switches reading and sending off and forgets
  what was read (unlinking stays on the phone). Strict offline mode and a switched-off browser are explained first.
  The built-in browser no longer names Overwatch in its user agent (`ollama-chat-desktop/…` slipped through).
- **Documents → Read for you** (PLAN-5 phase 5, `electron/doc-brain.cjs`, `doc-brain.db`): invoices, statements,
  receipts, quotes and contracts in the folders you choose, and PDFs, Word and Excel files attached to mail the mail
  brain reads, are read **once**: who it is from, number, date, total, due date, and whether you pay it or someone
  pays you (your own business name keeps your invoices out of To pay). Shown as **To pay**, **Owed to you**,
  **Dates to remember** and **All documents**, with Remind me, Open, Change… and a CSV list.
  - Checked by code, not trusted to the model: a total, number or date that is not written in the document is not
    kept (and it says so); 05/12/2026 read month first is put right; "30 days" is worked out from the invoice date.
  - The same invoice sent twice counts once; a newer statement of the same account replaces the older one.
  - **Bank details that differ** from the sender's last invoice are pointed out ("Phone them on a number you already
    have before you pay"), with a notification. Only a fingerprint and the last four digits are kept.
  - A bill both in an email and in its attached invoice is shown once (in Documents; Today links there).
  - Scanned pages without text are listed as not read. Your files are only read, never changed.
  - The morning brief adds bills from documents, changed bank details and invoices not paid to you.
- **Ask finds WhatsApp chats and documents**: two new desks, WhatsApp (when Read WhatsApp is on) and Paperwork.
- **Installer: Mail → Today was missing from the installed app.** The installer takes only the files listed in
  `package.json` (build.files); `mail-today.js` was not listed, so Today worked in development but not once installed.
  It is listed now, with `wa-today.js` and `home-brief.js`, and `npm run check` fails when `index.html` loads a
  script or style the installer would leave out.
- **Folders: full paths written with Windows short names** (`C:\Users\RUNNER~1\…`, 8.3 names) were refused as
  "not inside a folder the assistant may use", because listed folders are stored in their long form. Paths are now
  expanded to their real long form before the check. Found by the first CI run on GitHub.

## 4.0.0: every desk (PLAN-4 phases 5 to 10)

- **Open source on GitHub:** a README, user guide, building guide, architecture, security policy, contributing
  guide and CLAUDE.md; `npm test` runs every engine test (`tools/run-engine-tests.cjs`, which also fails a test that
  runs no checks); CI on Windows; real-file test answers moved out of the code into a private `expected.json`; an
  override (yauzl 3) so Electron installs completely on Node 24.
- **The app is now called Overwatch** (it was Ollama Chat): window title, Start menu and desktop shortcuts, the
  installer (`Overwatch Setup 4.0.0.exe`, installing to `%LOCALAPPDATA%\Programs\Overwatch`), help, exports,
  reports, photo sidecars, GitHub commit and pull-request notes, the install kit and the docs. What stays, so
  nothing is lost: your data folder (`%APPDATA%\ollama-chat-desktop`, now pinned so the new name can never move it),
  the installer's app id (installing 4.0 replaces Ollama Chat instead of sitting beside it), the GitHub work-branch
  prefix `ollama-chat/` (the branch rule), and the `OLLAMA_CHAT_*` settings for tests. New backups go to
  Documents\Overwatch backups; backups in Documents\Ollama Chat backups are still listed and can be restored.
- **New logo and app icon:** a watchful eye with a radar sweep in the iris, on a dark tile in the app's teal and
  cyan. A simpler drawing is used at 32 px and below so it stays clear on the taskbar and title bar
  (`assets/logo.svg`, `assets/logo-small.svg`; `npm run icons` makes the PNG and ICO files).
- **PC → PC report** (System, new tab): what changed since last week (apps installed, removed and updated, new and
  removed startup items, new errors, free space), crashes and Windows errors from the last 7 days (grouped, with
  counts), what starts with Windows, disk health and free space, hardware (processor and how busy it is, memory, graphics card and driver date,
  temperatures and disk wear where Windows shares them; a hot part, a worn disk or uncorrected read errors become a
  warning), what is using memory now, and every installed app.
  Read-only, from one PowerShell pass of about 4 seconds; one report kept per day (40 days); taken in the background
  daily or weekly (your choice, or only when you ask). **Check for updates** asks winget (uses the internet, only when
  you press it). Fixes go through Windows Settings (links to Startup, Apps, Windows Update). Home → Needs you shows
  crashes, a failing disk, a nearly full drive and new startup items; Ask knows the report.
- **Actions: one approval queue.** Overwatch can prepare a message (`message_prepare`, email or WhatsApp); it waits
  on the Actions page with exactly what will be sent and to whom. **Approve and send**, **Edit** or **Reject**. A failed
  send stays waiting with the reason. Every step is in the privacy log. Home shows "N messages waiting for your
  approval", and the Actions menu item a count.
- **WhatsApp Web** (Settings → Actions → Send WhatsApp messages, off by default): an approved message is sent through
  WhatsApp Web in the built-in browser, where you sign in yourself with the QR code. One message at a time; if you are
  not signed in, it says so and nothing is sent. You can also prepare one yourself on the Actions page.
- **Documents:** Word (.docx), PowerPoint (.pptx) and Excel (.xlsx, .xls, .ods) files are read on this computer
  (attach them in a chat or drop them on Documents). **Check spelling and grammar**, **Check the flow and clarity** and
  **Make the tone friendlier** now show **tracked suggestions** in the text: accept or reject each one, Accept all,
  then Copy the result or Save as text. A suggestion that does not quote your text exactly is dropped.
- **Documents → Test a site:** write the steps (`open`, `click "…"`, `type "…" into "…"`, `expect "…"`,
  `expect no "…"`, `wait 2`), or describe the test and Overwatch writes the steps for you to check. They run in the
  built-in browser, one at a time, with a picture after each and passed/failed per step. Only the sites the steps
  open: a page that tries to go elsewhere is stopped before it loads. Password and card fields are typed only on
  sites on this computer (localhost, .test). Tests can be saved with their last result.
- **Business** is now a desk page: **saved views** over your spreadsheets and databases (a read-only query, shown
  as a table or a bar or line chart), templates (invoice summary, overdue customers, helpdesk per application,
  resolution time), **Write the query** from your words (you check it; anything that changes data is refused),
  **trends** (the last period against the one before, in numbers), a limit that makes a "Needs you" card when crossed
  (checked every 30 minutes in the background), and Ask reads the views. Connect data is a button on the page.
- **Code → Work on code** (new first tab): pick a project folder or GitHub clone and a task: Explain the project,
  Review for bugs, **Review my changes** (the real git diff), Write or update the README, **Changelog from commits**
  (since the last tag), Comment a file, Security audit. File changes still ask each time; a read-only folder refuses
  writing tasks and says how to allow them; a GitHub clone only changes on a work branch.
- **Create:** the image generator is the Create desk. Local video was not added: testing whether it runs on your
  graphics card needs a large download, which waits for your go-ahead.
- **Ask at scale:** tested with 45 000 items (25 000 photos, 5 000 mails, 15 000 code files): indexed in under a
  second, searches in under 40 ms, 12.5 MB on disk. Fix: with many items, one that matched only a common word could
  outrank one that matched every word of the question.
- **Photos:** the vision model is unloaded as soon as a tagging pass ends (it no longer holds the graphics card for
  five more minutes). Descriptions stay in the library's catalogue; reports and Ask read them from there.
- Fix: **Photos → People → Download** (the face models) failed with `ERR_BLOCKED_BY_CLIENT`. The download went through the
  window's network path, which blocks every internet request from the interface; it now runs in the app's main
  process through the privacy check (refused in strict offline mode), is checked against its checksums as before, and
  is written to the privacy log. The test now downloads through the app from a local stand-in instead of copying files.
- Fix: the app's list of Chromium features switched off for privacy (no autofill or other background calls to Google)
  was being replaced by a later setting; it is one list again, with a test that keeps it so.
- Fixes: a site test keeps its pictures when another window covers Overwatch during the run (Windows stopped
  drawing covered windows); a long name on Home → Connected no longer runs past its row (shortened with …, full name on
  hover). The real-files test says which test files are missing and is skipped, instead of failing half-way.
- Tests: engine `pc-report`, `action-queue`, `documents`, `business`, `code-desk`, `ask-scale`; UI `desks-4`
  (PC report, Actions queue with a stand-in WhatsApp Web, Word text, tracked suggestions, site tests, Business views,
  Work on code).

## 4.0.0-beta.2: Mail triage and follow-ups (PLAN-4 phase 4)

- **Mail → Triage:** your newest mail in piles: **Needs your reply** (from people, sent to you, not answered; why it
  is there: asks you something, flagged, unread), **Follow up** (mail you sent with no answer after the days you
  choose: 2, 3, 5, 7 or 14), **Waiting on them** (not due yet), **FYI** (copied in, automatic, already answered,
  older than two weeks) and **Clean up** (newsletters and possible spam, with a link to Tidy up). Headers only; nothing
  changes on the server.
- An answer counts when it is in the thread (In-Reply-To / References) or comes from that person with the same
  subject. Your Sent folder and the mail this app sent are both checked; when you followed up already, only the
  newest message counts. Mail to no-reply addresses and mail over 60 days old is not tracked.
- **Draft follow-up** writes a short, polite follow-up in your voice into Write, as a reply in the same thread.
  **Draft reply** does the same for mail that needs your reply. Nothing is sent until you press Send.
  **Later** puts a follow-up off for 3 days, **Done** removes it (remembered), **Undo** brings it back.
- **Home → Needs you:** "N follow-ups due" and "N emails to reply to", opening Triage. Home only uses what Mail last
  read (when you open Mail, Triage is read in the background); it never asks the mail server itself.
- **Ask** knows it too: "which emails have I not replied to?", "who am I waiting on?" (with Read email switched on).
- Fix: the email writer said "no local text model is installed" when used first thing after starting the app.
- Tests: engine `mail-triage` (rules, and against the local IMAP test server), UI `mail-triage` (IMAP and SMTP test
  servers, mock model).

## 4.0.0-beta.1: Ask (PLAN-4 phase 2)

- **Ask from Home answers from your own things, with sources.** One local index (`ask.db` in the data folder) covers
  your photos (folder, shoot, people, tags, description, camera, date, your rating), mail headers (only the folders
  each account lets the assistant read), this PC (live readings, warnings, drives, installed apps), files in your code
  folders and repository copies (path and first lines), documents and notes (the existing document index), business
  data (sources, tables and columns, API endpoints) and earlier chats (their summaries).
- The index is searched **before** the model starts, so even a model without tools answers from what was found; the
  model can look again per desk (`ask_photos`, `ask_mail`, `ask_pc`, `ask_code`, `ask_documents`, `ask_business`,
  `ask_chats`). In an Ask, only these are offered.
- **Every answer cites.** Items are numbered once per answer; **[n]** in the answer and the **Sources** list open the
  item: a photo in the viewer (with the other cited photos), a message in Mail, a file shown in its folder (never
  opened or run; only inside your folders), an earlier chat, or the desk. If nothing matches, it says so instead of
  guessing. Follow-ups in that chat stay an Ask.
- **Answers are checked before you see them.** An answer that cites a number nothing was found for, lists an item
  as something it is not, or names a file no found item has, is replaced by an honest "I found nothing about that in
  …" (with the closest items, if any). In testing, a real 8B model made up four "Paris 2019" photos that did not exist;
  the check stopped it.
- **Search by words and by meaning.** Full-text search (SQLite FTS5) with a cut-off for weak matches, and a question
  that names a desk ("photos of…", "in my mail…") is answered from that desk first. With an embedding model you
  installed yourself (such as `nomic-embed-text`), items are embedded in the background while the app is idle and
  matches by meaning are fused in. Nothing is downloaded by the app.
- The index refreshes itself when you ask (each desk on its own timer: PC every 2 minutes, mail 15, photos 10, code
  and business 30). **Admin → Ask index** shows each desk's count, when it was updated, any error, the meaning-search
  progress, **Refresh now** and **Clear** per desk.
- Tests: engine `ask` and `ask-sources`; UI `ask` (mock) and `real-ask` (real model, scratch files).

## 3.16.0: People that learn, Overwatch, lighter install

- **The assistant is Overwatch.** It refers to itself as Overwatch and answers to the name ("Overwatch, …" is taken as
  talking to it). Naming is gone: no Rename button, no Settings field, no "your name is …" in chat.
- **Photos → People:** faces found and compared on this PC (OpenCV YuNet and SFace, 39 MB, downloaded only from a
  button and checked against known checksums). Faces that look alike are grouped; groups are offered with the name of
  the model whose shoot folders they come from. Name a group once and new faces like it are suggested as that person;
  **Confirm all**, **×** for "not this person" (never suggested again), **Start again**. Named faces become the photo's
  people, so search, move rules, XMP sidecars and reports use them. Admin lists the face models (Check files, Remove)
  and the Photos check offers the download.
- **Photo viewer:** click any photo (shoots, posting sets, Find, rule previews) for a large view with its people,
  shoot, kind, description, sharpness, camera and keywords. Keys: ← → move, **P** pick, **X** reject, **1–5** stars,
  **0** clears stars, **Esc** closes; pressing P or X again clears it. Choices show in the shoot when you close it.
- **Find** filters by **person** (names offered) and **your rating** (picks, rejects, not rated yet, 3+/4+/5 stars);
  kinds include meme and artwork.
- **Lighter:** only the English interface language files of the runtime are installed (about 44 MB less on disk).
  The face runtime reuses the voice engine's WebAssembly build (adds 0.4 MB, not 30 MB).
- Fixes: a RAW and its JPG count as one photo in the shoot list and in rule previews.

## 3.15.0: Photos for a photographer (includes 3.14: Admin)

**Shoots** (Photos → a library → Shoots)
- Reads your **Model Name → Date** folders and says what it understood (people, shoots, date range, folders that do
  not fit). You confirm once; corrections like `Mia & Tom = Mia Jones, Tom Lee` are allowed. Every photo then carries
  its people and shoot. Dates in folder names: 2024-03-12, 20240312, 12-03-2024, "March 2024", with text after.
- **Measure quality:** sharpness (compared with the shoot's own best frames, so soft light is not "blurry") and blown
  highlights or crushed shadows, measured on this PC.
- **Each shoot:** frames, usable, picks, rejects, looks (a new look after a pause or a change of light), bursts folded
  to their best frame, a RAW and its JPG counted as one. Rejects say why (soft, blown highlights, a better frame of
  the same moment). **Pick** and **Reject** buttons: your choice always wins.
- **Posting sets for several platforms:** Instagram feed (4:5, up to 10), stories (9:16), Facebook, X (up to 4),
  Threads, website gallery. Strongest image first, chosen for variety (looks, framing), crop shown ("keeps 53%"),
  mature images flagged and can be left out, **posted before** warnings (also for near copies). **Swap**, **Draft
  caption** (caption and alt text from your local model, for you to edit), **Copy caption**, **Mark as posted**,
  **Export** (cropped and sized per platform, numbered, no camera data or location in the files).
- **Shoot report** (opens in your browser, or **Save as PDF**): stats, looks, picks, a set per platform, rejects with
  reasons, contact sheet. **Library report:** files, shoots, people, new this week, posted, and archive health (extra
  copies and space, unreadable, RAW without JPG and the other way, undated, outside the layout).
- **XMP sidecars:** people, keywords, description, stars and pick/reject labels written beside the photos for
  Lightroom, Bridge and Capture One. Originals untouched; sidecars from other programs are left alone.

**Move rules** (Photos → Move rules)
- A rule: which photos (person, kind, genre, keyword, quality, stars, picks or rejects, age, mature) → a folder with
  `{person} {year} {month} {date} {kind} {genre} {shoot} {camera} {topic}`. Preview first (photos, files, folders,
  space needed and free, renamed clashes, examples). A RAW, its JPG and its sidecar move together; nothing is
  overwritten or deleted; across drives each copy is checked byte for byte before the original goes. **History** with
  **Undo** for every run. Copy instead of move is an option per rule.

**Tagging**
- New kinds: **meme** and **artwork**; each photo gets a **description**, written with the person's name and shoot
  date when the layout gives them, and the words on a meme. Descriptions and meme text are searchable.

**Not in this version (next):** face recognition that learns (needs two small face models downloaded once, with your
OK), the filter sidebar and full-screen viewer.

## 3.14.0: Admin panel, modules, voice you can check (released inside 3.15.0)

**Admin** (in the menu, above Settings)
- **Modules:** every part of the app with one switch: **On**, **While in use** (Photos, Create, Voice, Browser: loaded
  when you open or ask for it, let go after 5 idle minutes) or **Off** (out of the menu and the assistant, background
  work stopped, models let go; its data stays). Each has **Check**, which lists what works and what is missing in
  plain words, with the one button that fixes it (Start Ollama, Download voice, Open Mail…). **Check everything**
  runs them all.
- **Models and downloads:** Ollama models (size, loaded now, Unload, Remove), the voice models (Whisper small and
  Kokoro: downloaded or not, size, **Check files**, **Test**, **Download**, **Remove**) and the picture engine and
  models. Nothing downloads without a button press.
- **Voice test, step by step:** speaking on the graphics card (or the processor), playing the sound, Whisper writing
  back what was said, and the microphone (found, allowed, giving sound). A voice that does not work now says which
  step fails.
- **Storage:** what the app keeps on this PC, by kind, with a total; caches that rebuild themselves can be cleared.
- **Recent errors:** every failing request is recorded under its module, in plain words, with Copy and Clear. It
  stays on this PC.
- **Maintenance:** Check everything, Back up now, Tidy up connections, open the data folder, restart the app.

**Voice**
- An answer is no longer dropped silently when the voice device has not been chosen yet; if voice is not set up,
  it says so and points to Admin.
- Checked in the packaged app on a test profile: Kokoro speaks on the B580 (WebGPU, about 6 s for a sentence) and
  on the processor, and Whisper small writes the sentence back word for word.

**Under the hood**
- `electron/modules.cjs` declares every module once (switch modes, health check, folders on disk); the old
  Settings → Functions switches stay in step with it.
- Window errors and failing requests go to `errors.jsonl` in the app's data folder (last 200).

## 3.13.0: lighter, Phase 1 (Ask box and desks), and the Nova look

**The Nova look**
- One dark theme (dark greys, cyan and teal, rounded cards, soft glows, thin scroll bars). Light mode, its button and
  every light style are gone.
- A labelled menu that folds to icons and remembers it, with the assistant's status (Ollama, models) at the bottom.
- Home: status line, greeting, a sphere of points over soft waves (drawn on this PC, paused when Home is hidden, still
  in lean mode), the Ask bar with Ctrl+K, voice and attach, quick actions, and an **At a glance** panel with Needs
  you, scheduled tasks and Connected. The desk cards on Home are gone; the desks are in the menu.
- Fonts stay the ones Windows has (Segoe UI Variable, Cascadia Mono); nothing is loaded from the internet.
- `npm run check` now fails when two of the window's scripts declare the same name (a new Tidy up function had
  replaced the Mail tidy-up's own).

**Phase 1 of PLAN-4**
- Home is the Ask box, with **Needs you** cards (drafts waiting, PC warnings and PC check, serious code findings,
  skills to approve, Ollama or models missing) and scheduled tasks.
- The menu is Home, Chats and 8 desks: Photos, Mail, PC, Code (GitHub, Audit report, Folders as tabs), Create,
  Documents, Business, Actions.
- New **Documents** desk: drop a document or image, ask, or run a writing check (spelling and grammar, flow and tone,
  plain words, summary, image description).
- New **Actions** desk: recent decisions and the link to what the assistant may do.

**Tidy up**
- One page lists everything connected (files, databases and APIs, photo libraries, folders, GitHub copies, mail
  accounts, scheduled tasks), with tick boxes, **Select test leftovers**, and one **Remove selected** that asks first.
  Only links are removed; files, databases, photos and mailboxes stay. A GitHub copy is the app's own clone, and
  that copy is deleted. Opens from Home (quick action, and Needs you when something is no longer on disk).

**Voice: no options, the best only**
- Windows voices removed. Speech recognition is always Whisper small; the voice is always Kokoro "Heart" (its
  best-rated voice), on the graphics card when WebGPU works, otherwise the CPU. One **Set up voice** button downloads
  both. Speed, volume, pitch, language, model and voice pickers are gone; hands-free is always on.
- Interrupting by speaking switches on only after **Check interrupting** passes (Space or a tap always interrupts).
- Older Whisper tiny or base downloads stay in the voice-models folder and are no longer used.

**Lighter and quicker**
- The installer leaves out files the app never loads: source maps, type definitions, package readmes and tests,
  Kokoro's bundled voices (the voice comes from the downloaded model), the browser-only Microsoft sign-in library,
  and unused chart.js and SheetJS builds.
- The Excel library loads on first use instead of at start-up.
- About 33 KB of style rules for removed screens deleted; the last energy fields removed.

## 3.12.0: refocus, Phase 0 (removing what does not serve the goal)

The goal (see [docs/PLAN-4.md](docs/PLAN-4.md)): a local assistant you can ask about your photos, mail, PC, code, documents and
business data, that does the work in each area and acts for you only after you approve.

**Removed**
- Specialist agents (the Agency: 283 roles, the picker, the Specialist card, the Specialists page and switch). The
  email writer keeps its ten writing roles in `electron/roles.json`.
- Plan and Recommend modes, and Settings → Actions → Run plans step by step. Plans and recommendations in older
  chats are shown read only.
- The command center: KPI cards, model mesh, list filters and the start-up animation. The chat list, chat header,
  answer traces and keyboard shortcuts stay.
- The assistant dashboard (charts, token use, activity, abilities) and its switch. Scheduled tasks moved to Home.
- The Ultimate layout, its panels and the Simple/Ultimate switch. There is one layout.
- Energy per answer and the electricity price (they measured NVIDIA cards only).
- Weather (the switch, home town, the open-meteo lookup and its Privacy Guard purpose).
- Settings → Roadmap.

**Hidden, still working**
- Learning and Browser have no menu entry; open them from Settings → Functions (**Open**).

**Kept on purpose**
- Data & APIs: databases and APIs become the Business desk (invoices, customers, helpdesk, trends per application).

**Housekeeping**
- Removed files are archived in `outputs/removed-3.12` (not deleted); a source snapshot from before the change is
  `outputs/snapshots/before-3.12.0.tgz`.
- Docs: README, PLAN-4, this changelog and tests/README. AUDIT, PLAN-3, ROADMAP, UAT, MODEL-PROMPTS,
  OPENJARVIS-REVIEW and ENHANCEMENT moved to docs/archive (in the owner's own copy, not in this repository).
- Tests updated for the removals; new `home-tasks.mjs` and `storage.mjs`.
