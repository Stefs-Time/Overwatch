# Overwatch for Windows

Overwatch (called Ollama Chat before 4.0) is a private assistant that runs on your own computer, with local AI
models through [Ollama](https://ollama.com). Updating from Ollama Chat keeps your chats, settings and libraries.

A friendly Windows desktop chat app for [Ollama](https://ollama.com). Your models run on your own computer (or on one Ollama server on your network). The app does not bundle Ollama or model files; its built-in **Setup** installs and starts Ollama and downloads models for you.

## 5.0: Follow up

**Home → Follow up** is one list of everything that is waiting, across mail and WhatsApp:

- **Waiting for your answer:** emails and WhatsApp chats where someone asked you something.
- **Waiting for your approval:** replies you prepared that sit in Actions. If a send failed it says why, in red.
- **No answer yet:** emails you sent that nobody answered after the days you chose in Mail → Follow-ups.

Urgent things and failed sends are at the top, then whoever has waited longest. Press **Email** or **WhatsApp** to
see one channel. Press a row to go where you deal with it: Mail → Today, Follow-ups or Actions. Nothing is sent
from this list.

A WhatsApp chat counts as answered only when your reply was really sent. While the reply waits in Actions the chat
shows as waiting for your approval; if you reject the reply, the chat waits for your answer again.

## 5.0: Instagram and Facebook

**Instagram & Facebook** in the menu shows who is waiting for your answer on your Instagram account and your
Facebook Page, in Mail → Today, and adds them to Home → Follow up.

- **Connect once.** Press **Connect Instagram…** or **Connect a Facebook Page…** and follow the steps shown: you
  make an access token at Meta and paste it in. Overwatch never asks for your password. The full guide, with what
  each error means, is `docs/META-SETUP.md`.
- **What you need:** an Instagram professional account (Creator or Business; a personal one can be switched for
  free) and, for Facebook, a Page. Meta does not let any program read a personal Facebook profile's messages.
- **Reply…** opens your reply to check. It then waits in **Actions** and is sent only when you approve it.
- **Meta's rules:** you can only answer someone who wrote first, within 24 hours of their message. After that
  Overwatch says so, and you answer in the Instagram or Facebook app.
- **Disconnect…** removes the token and what was read from this computer.

## 5.0: Photos → Gallery

Open a photo library and choose **Gallery**. Every photo is there, newest first, in rows that fill the window.

- **Order by** date taken, file name, folder, your stars, score, sharpness, file size or picture size. The button
  beside it turns the order round. **Thumbnails** makes them small, medium or large.
- **Click** a photo to open it in the viewer. There the mouse wheel, a double click or **+** and **−** zoom, and
  dragging moves the picture. Type in **Add a tag** and press Enter to tag it; **×** takes a tag off.
- **Select several** with the tick on a photo, Ctrl-click, or Shift-click for everything in between. A bar appears:
  give them stars, mark them **Pick** or **Reject**, add or remove a tag, or add a person. **Ctrl+A** selects all
  that match and **Esc** clears the selection.
- **Filters** narrows the grid as you type: kind, person, genre, words, year, score, your rating, your tag, and
  **Only photos with copies**. A photo with copies shows a badge; press it to go to Duplicates.
- **Your tags** are your own words. Tagging with a model never changes them, and they are written into the XMP
  sidecars as keywords, so Lightroom and other programs see them.
- **Sort what matches into folders** copies or moves the photos now in the grid. It asks first, as before.

Apart from that sort, nothing in the Gallery moves, renames or changes a photo file.

## 4.1: Mail → Today

**Mail → Today** is your mail, read for you on this computer. Overwatch reads each new email from a person, and each
bill or booking, **once** with your strongest local model that fits. Newsletters and spam are sorted from their
headers and never reach the model. You then see:

- **Needs you**: most urgent first. Each email has a one-line summary, what it asks of you, and up to three short
  replies. Click a reply and the email writer turns it into a full reply in your voice, in **Write**. Nothing is sent
  until you press Send. **Write my own…** lets you say what the reply should say. **Conversation** shows the whole
  thread, a line per email. **Tomorrow** puts the email away until 08:00. **Done** means no reply is needed.
- **Reply in a row**: works through every email that needs you, one after another. A draft is ready for each; edit
  it, then **Send** (Windows asks you to confirm), **Skip**, or **Done, no reply**.
- **To do**, **To pay** and **Coming up**: tasks, amounts and dates found in your mail. Tick them off when they are
  done or paid. Overwatch never pays anything.
- **For your information**: everything else, a line each.

**Add to calendar** (on a date) and **Remind me** (on a bill or to-do with a date) open the item in your own calendar
app, as an `.ics` file; save it there to keep it. **Save attachments of bills and receipts in** a folder you choose,
and Overwatch files the PDFs and pictures from bills and receipts there by itself, a folder per month. Programs and
scripts are never saved. Urgent mail that needs you shows a Windows notification.

In an open message, **Save…** next to the attachments saves them in a folder you pick. In **Write**, **Insert a
snippet** adds text you saved before (banking details, an address); **Save as snippet…** keeps the selected text, or
the whole message. **Tidy up** lists newsletters you never open first, so you can unsubscribe in one place.

**WhatsApp**, below your mail in Today: press **WhatsApp** in the menu on the left (also on Home, under what is
connected). There is nothing to set up or switch on. If this computer is not signed in, WhatsApp Web opens on the
Browser page with the code. On your phone open WhatsApp → Settings → Linked devices → Link a device and point it at
the code; Overwatch sees that you are signed in, reads your chat list and shows your chats in Today. If this computer
was unlinked on the phone, Today and Home show **Sign in to WhatsApp**: press it to get the code again. **Forget what
was read…** removes the summaries (to sign this computer out, remove it under Linked devices on your phone).
**Read WhatsApp now** reads your chat list, without opening
any chat, so nothing is marked read. You see the chats waiting for your answer, with a summary and short replies,
to-dos from your chats, and the other unread chats in a line each. Click a reply (or **Reply…**), change it if you
like, and it waits in **Actions**; it is sent to that chat only when you approve it there. If this computer is not
signed in when you approve, the sign-in opens by itself. **Done** puts a chat away until a new message comes. The
chat list is read every 30 minutes; in Today you can change that to every 15 minutes, every hour, or only when you
ask.

**Documents → Read for you**: press **Add a folder…** and choose where you keep invoices, statements and contracts.
Overwatch reads each PDF, Word and Excel file there once, on this computer, and also documents attached to your email.
You see **To pay** (soonest first, overdue in red), **Owed to you** (invoices you sent; type your business name under
Settings so they are not counted as yours to pay), **Dates to remember** (a contract that ends, a quote that expires)
and **All documents**. Tick one when it is paid. **Change…** puts it right when it was read wrongly. A warning shows
when an invoice asks you to pay into a different bank account from last time: phone the sender on a number you already
have before you pay. A total that could not be confirmed in the document is not shown: open the document. **Save the
list as a spreadsheet…** gives a CSV for your bookkeeper. On an invoice someone owes you, **Chase…** writes a reminder (friendly, second or
final) with the invoice number and amount; read it, change it, and it waits in **Actions** until you approve it. Ask can find any of them ("what did Acme invoice in
November?").

**Your week** (the link next to Your day on Home): what you paid and were paid this week, what you dealt with, what
is slipping, and the week ahead. You can have it read aloud, and get a notification on Friday afternoon, Sunday
evening or Monday morning.

**Your day**, at the top of Home: today's and tomorrow's appointments, who is waiting for you (mail and WhatsApp),
bills, to-dos, follow-ups, messages waiting for your approval, and anything to check on this PC. Click a line to go
there. **Read it to me** reads it aloud with the local voice. **Tell me when it is ready** sends a notification each
morning at the time you choose.

**Read new mail now** checks for new mail straight away. **Check for new mail** can also run every 15, 30 or 60
minutes while Overwatch is open; by default it runs only when you open Mail. Only the last two weeks are read, at most 60 emails at a time, and only while the assistant is not
busy answering you. Home shows "N emails need you" and bills due this week. A message you open in **Mail** shows
"In short" at the top. **Ask** can find an email by what it asks of you.


- **PC report** (System → PC report): what changed since last week, crashes and errors, startup apps, disk health,
  hardware (processor, graphics card and driver, temperatures where Windows shares them), memory. Read-only; daily or weekly in the background.
- **Actions**: messages Overwatch prepares (email or WhatsApp) wait for **Approve and send**, **Edit** or **Reject**.
  WhatsApp goes through WhatsApp Web in the built-in browser, where you sign in yourself.
- **Documents**: Word, PowerPoint and Excel files are read on this computer; writing checks show tracked suggestions
  you accept or reject; **Test a site** runs your steps in the built-in browser with a picture per step.
- **Business**: saved views over your spreadsheets and databases, with charts, trends and limits that raise a
  "Needs you" card.
- **Code → Work on code**: explain, review (including your uncommitted changes), README, changelog from commits,
  comments, security audit.

## 4.0 beta 2: Mail triage and follow-ups

**Mail → Triage** sorts your newest mail into *needs your reply*, *follow up* (you sent it, no answer after N days),
*waiting on them*, *FYI* and *clean up*. **Draft follow-up** and **Draft reply** write in your voice into Write;
nothing is sent until you press Send. Home shows "N follow-ups due" and "N emails to reply to" from what Mail last
read. Headers only; nothing changes on your mail server.

## 4.0 beta 1: Ask, with sources

Type a question on Home ("photos of Sarah from 2023", "which file reads invoices?", "who do I call about the geyser?",
"what's installed on my PC?") and Overwatch answers **from your own things only**, with numbered sources you can click:
a photo opens in the viewer, a message in Mail, a file is shown in its folder, an earlier chat opens. If nothing
matches, it says so. The index lives on this PC (`ask.db`) and covers photos, mail headers, this PC, your code folders,
documents and notes, business data and earlier chats; it refreshes when you ask. With an embedding model you installed
yourself (such as `nomic-embed-text`), it also searches by meaning. **Admin → Ask index** shows what is in it.

## 3.16: People, Overwatch, lighter

**Photos → People** finds faces on this PC and groups faces that look alike. Groups from one model's shoot folders are
offered with that name ("Yes, name them"). Once you name someone, new faces like theirs are suggested as them (dashed
border) until you **Confirm all**; **×** on a face means "not this person" and it is never suggested as them again.
Named people go into the photo's people, so search, move rules (`{person}`), sidecars and reports use them. The two
face models (YuNet and SFace from OpenCV, 39 MB) download only when you press **Download** (People or Admin), are
checked against known checksums, and run on this PC. **Start again** forgets the faces of a library.

Click any photo for the **viewer**: ← → to move, **P** pick, **X** reject, **1–5** stars, **Esc** to close. **Find**
filters by person and by your rating as well as kind, genre, words, year and score.

## 3.15: Photos for a photographer

Open **Photos**, add your shoots folder, **Scan**, then the **Shoots** tab: confirm the Model Name → Date layout once,
**Measure quality**, open a shoot for picks, rejects (with reasons), looks, and a **posting set** per platform with
crops, caption drafts, "posted before" warnings and **Export**. **Shoot report** and **Save as PDF** make a report with
a contact sheet. **Write XMP sidecars** shares tags, people, stars and labels with Lightroom. **Move rules** move photos
by their tags into folders you choose, with a preview, checked moves and **Undo**. Your originals are never changed
and nothing is deleted.

## 3.14: Admin

**Admin** (menu, above Settings) runs and repairs the app: every part as a module (all of them are always on),
**Check** with the fix for whatever is missing, every model and download with **Check files / Test / Download /
Remove**, a step-by-step **voice test**, storage, recent errors and maintenance. If voice does not work, open
Admin → Models and downloads → Voice → **Test**: it shows which step fails.

## 3.13: one Ask box and 8 desks

The app is being refocused on one goal: a local assistant you can ask about your photos, mail, PC, code, documents
and business data, that does the work in each area and acts for you only after you approve. The plan is in
[PLAN-4.md](PLAN-4.md); what changed in each version is in [CHANGELOG.md](../CHANGELOG.md).

- **The look (Nova):** one dark theme in dark greys with cyan and teal; light mode is gone. The menu on the left
  has labels and folds to icons (the arrows at its top; it remembers), with the assistant's status at the bottom.
- **Home** is a status line, a greeting, a moving sphere of points (it livens up while you type and while an answer
  comes in; it stays still in lean mode or with reduced motion, and only draws while Home is on screen) and the
  **Ask bar** (Ctrl+K puts the cursor there; the microphone opens voice, the paperclip opens Documents), with quick
  actions under it. The **At a glance** panel on the right has **Needs you** (drafts waiting, PC warnings, serious
  code findings, skills to approve, Ollama not running; only what is already on this PC is checked), your
  **scheduled tasks** and what is **Connected**, with a link to Tidy up.
- **The menu:** Home, Chats, then the desks **Photos**, **Mail**, **PC**, **Code** (GitHub, Audit report and Folders
  as tabs), **Create** (images), **Documents**, **Business** (spreadsheets, databases and APIs), **Actions**; then
  Models and Settings. Since 4.1 beta 5 the menu also always shows **Browser**, **WhatsApp**, **Learning** and
  **Tidy up**.
- **Documents (new):** drop a document or image, then ask, or pick Summarise, Check spelling and grammar, Check the
  flow and tone, Rewrite in plain words or Describe the image. It opens as a chat, read on this PC.
- **Actions (new):** the recent decisions (approved, declined, refused) and a link to what the assistant may do.
  Every outside step still asks in its own dialog.
- **Tidy up (new):** **Tidy up** in the menu (or Home → **Tidy up connections**) lists everything connected: files, databases and APIs, photo
  libraries, folders, GitHub copies, mail accounts and scheduled tasks. Tick what you no longer need (or **Select
  test leftovers**: names or paths with test, temp, sample or demo, and anything no longer on disk) and remove it in
  one step. Only the link is removed; your files, databases, photos and mailboxes stay. Needs you says when a
  connection points to something that is no longer there.
- **Voice has no options:** Whisper small and one natural voice (Kokoro "Heart"), set up in one step. Windows
  voices are gone.
- **Sharper listening (4.1 beta 6):** in voice mode → settings, **Download** under Sharper listening fetches Whisper
  large v3 turbo (about 1.6 GB, once). It runs on your graphics card and gets names, numbers and accents right far
  more often. It is checked on your PC first: the voice says a sentence and the model must write it back. If the
  check fails, Whisper small carries on and the page says so. Admin → Models has the same Download, a Test and Remove.
- **Removed in 3.12:** Specialist agents, Plan and Recommend modes, the command center cards, the dashboard, the
  Ultimate layout, energy per answer, Weather and Settings → Roadmap. **Learning** and **Browser** kept working;
  since 4.1 beta 5 both are in the menu again.
- **Chats:** your chats on the left, each answer with a **trace** (route, tools, warnings).
- **Settings → Functions:** every function is always on and in the menu; there is nothing to switch on or off.
- **Keyboard:** **/** puts the cursor in the message box; **Esc** stops an answer; **Ctrl+Shift+D** opens the PC
  monitor; **Ctrl+K** puts the cursor in the Ask bar on Home, and
  starts a new chat on any other page.
- **Graphics cards from every maker:** NVIDIA through `nvidia-smi`; Intel Arc and AMD from Windows itself.
- **Colours:** dark only (the Nova look); fonts are the ones Windows already has, so nothing is loaded from the internet.

## Assistant name

The assistant is called **Overwatch**. It refers to itself as Overwatch, and you can address it by name ("Overwatch, what is on today?"). The name is fixed and cannot be changed.

## What it does

Overwatch is your **personal assistant**, private and on your own computer.

- **Remembers you**: when you tell the assistant a lasting fact ("remember that…", "my name is…", "I live in…"), the app offers to save it, and the assistant then knows it in every chat. Nothing is saved without **Save**. See, change or delete everything in Settings → Memory. No extra model call is used to spot facts.
- **Safety checks on outside text**: documents, PDFs, attached files, project files, database rows and API replies are checked for hidden instructions ("ignore your previous instructions…"). The model is told they are information, not requests; the answer says so, and the audit log records it. Passwords, keys and tokens in them are masked before a model or a log sees them. Key and password files in a project folder (`.env`, `*.pem`, `id_rsa`…) stay closed to the model.
- **PC privacy check**: Privacy & system → Privacy Guard → **Check this PC**. It checks drive encryption (BitLocker), whether Ollama is open to the network, the firewall, virus protection, Remote Desktop, remote-access apps and cloud-synced folders. Read-only, no administrator rights, and it runs only when you press the button.
- **Smarter document search**: long documents and notes are searched with ranked full-text search (SQLite FTS5), plus search by meaning when an embedding model such as `nomic-embed-text` is installed. A passage that says the same thing in other words is still found. The index is kept in `knowledge.db` and updated only when a document changes.
- **Spoken briefings**: a scheduled task can read its result aloud in the app's voice, made on this PC.
- **Scheduled tasks**: ask your assistant something on a timetable (daily, weekdays, weekly, or every few hours). Tasks run only while the app is open, one at a time, and never over an answer in progress. They get no tools, so they can look things up and write (PC status included) but cannot open, change or send anything. Each result goes into its own chat. If the PC or app was off, a missed task runs once when you are back. Tasks use Auto, so a model may load when one runs.
- **Guided setup**: detects whether Ollama is installed and running, installs it (winget), starts it, and walks a new user through downloading a first model. It opens automatically on a fresh PC.
- **Model manager**: download models with a progress bar, stop/resume downloads, remove models, and see recommended models matched to the PC's memory. Models are tagged **tools**, **vision**, and **thinking**.
- **Chat**: streaming replies, collapsible "thought process" for reasoning models, code blocks and tables with Copy buttons, Retry, speed stats, chat search, pinning, and Markdown export.
- **Attachments**: attach, drag in, or paste images (vision models), text/code files, PDFs, and Word, PowerPoint and Excel files. Documents are sent as their text, read on this computer; scanned PDFs have no text and are refused with a note. The old `.doc` and `.ppt` formats cannot be read: save those as PDF first.
- **Project folders**: give a chat a folder. With a tools model the assistant can search, read, create, and edit files, and run commands. Every write and command asks first.
- **Screen help**: share a screenshot and the assistant describes what it sees. Any tools model can open an app by its Start-menu name ("open Opera GX"), and a vision + tools model can also click, type and press keys on a shared screenshot. You approve every action.
- **Actions**: Settings → Actions lists what the assistant may do outside the app. There are no switches: everything on the list is always available.
  - **The list:** send email, send WhatsApp messages, read WhatsApp, read email, sort email, read web pages, open links in your browser, use the built-in browser, change data through APIs, screen actions, sort and move photos, push to GitHub, check dependencies, prepare payments, and cloud AI models. Each one says **Asks each time** or **Logged**.
  - **Approval:** every action that leaves the app (an email, a message, a link, a change, a click) shows exactly what will happen and waits for **Allow once** or **Decline** (or **Approve and send** on the Actions page). Every decision is logged. In voice mode the approval is also asked out loud and answered by voice (yes / no; "confirm" for anything that cannot be undone).
  - **Always yours:** typing passwords, codes or card details on websites, and moving money. The app never does these.
- **Photos at scale, RAW, and Clean up and sort (3.11.2)**:
  - **Very large folders stay responsive:** near copies are found in a background thread right after each scan (a fast index: about 6 seconds for 150,000 photos, instead of minutes with the app frozen); counts and the Duplicates tab read the catalogue directly and show the first groups.
  - **RAW files** (CR2, CR3, NEF, NRW, ARW, DNG, RAF, ORF, RW2, PEF, SRW and more) are read through the previews inside them, turned upright the way the camera was held: camera, date, the camera's real size, fingerprint, thumbnail and tagging. **TIFF, HEIC, WebP** and similar are read through Windows' own image reader.
  - **One shot:** a RAW file, its JPEG and its edits (`-Edit`, `-Edit-2`, `-Enhanced-NR`, `_DxO`…) are one shot: never "copies" of each other, and sorted together.
  - **Photos → Library → Clean up and sort this folder:** choose the layout (default Camera model / Date (year, then day) / Theme), what happens to exact copies (move aside into `_duplicates`, delete for good, or leave), Preview (photos, copies and their size, the size after, RAW + JPEG pairs, the new folder tree), then run it in the background. Every copy is checked against the kept one on disk before it is removed; every move is logged and **Undo the last clean-up** puts it back (deleted copies cannot come back). The theme needs tagging; untagged photos go to `_untagged` until you tag and run it again.
  - The assistant can preview and run the clean-up too (`photos_cleanup`, after your approval); it only ever moves copies aside.
- **Back up everything (3.11.1)**: Settings → General → **Back up everything** writes one .zip to Documents\Overwatch backups (backups made before 4.0 stay in Documents\Ollama Chat backups and are still listed; chats, generated pictures, memory, lessons and skills, email drafts, audits, scheduled tasks, settings; passwords and tokens stay encrypted for this PC). It is checked after writing.
  - **Back up, then clear chats and pictures** (also on Home: **Back up and start clean**) asks first with the counts, makes and checks the backup, then removes every chat (with its summaries and notes) and every generated picture. Memory, lessons, skills, settings, email and models stay.
  - **Restore a backup…** brings chats and pictures back (only what is missing; a backup of what is there now is made first).
- **Adult themes (3.11.1; off by default since 4.1.0-beta.8)**: switch it on in Settings → General → Adult themes, if you want it. A choice you saved before is kept. When it is on, the assistant writes mature and explicit content between adults when asked (romance, erotica, nudity, profanity, dark fiction) without refusing or adding warnings. Two limits never change: nothing sexual involving anyone under 18, and nothing sexual about real people without their consent; the Images function refuses pictures that put minors with nudity or sexual content. The setting is for what the assistant writes, not for pictures made on the Create page. Local models can still be tame on their own.
- **Email tidy-up and management (3.11)**: Email → **Tidy up** looks at the newest 500 messages and suggests, in this order:
  - **Spam and phishing**, with the reasons for each (the mail server's own spam flag, failed SPF, DKIM or DMARC, a name or address pretending to be a known brand, look-alikes such as "paypa1", replies going to a free address, pushy words, attachments that can run code). Suggested: **Move to Junk** (made if missing). Opening such a message shows the same warning and a Move to Junk button.
  - **Marketing and newsletters** per sender, with **Unsubscribe…** when the sender offers a page: it asks first, names the site and opens it in your own browser. Never offered for suspected spam (unsubscribing confirms your address).
  - **A folder per sender** who writes often (3, 5 or 10 messages, your choice): the folder that already fits, or a new one (its name editable), made when you apply.
  - Notifications, old read mail and large messages, as before. A message is in one group only; Apply asks once and says which folders it will make.
  - **Rules** can move to a new folder (made when the rule first runs) or to Junk; **Run all rules**; and **Run my rules each time I open Email** (off by default).
  - **The assistant** uses the same: it finds spam with the reasons, acts on a group by its name, makes a folder only when asked (you approve it), and saves and runs rules after your approval. It never tells you to click a link in suspected spam.
- **Smaller items (3.10.1)**:
  - **Models page:** a model under 3B that you did not choose yourself is marked **Background only**: Auto does not pick it for chats; it still writes summaries and tidies. A filter shows them, and a note offers **Remove…**, which names them, says how much space it frees and asks first.
  - **Web pages**, **Voice** and **Scheduled tasks** are always on. Their switches in Settings → Functions are gone (4.1 beta 5).
- **Learning (3.9)**: press **Learning** in the menu on the left. Everything is plain Markdown in the memory folder (`LESSONS.md`, `skills/<name>/SKILL.md`), which you may edit.
  - **Rules you gave:** say it once in a chat (“no, always…”, “from now on…”, “never…”) and it is kept for every chat. The chat shows “Learned” with Undo and Edit.
  - **Fixes it found:** when a tool went wrong in a task and the next try worked, the app writes down what worked; it comes along when the same tools are used. Never from a task that read text trying to give orders, and never with your full file paths.
  - **Skills:** after a task that went well, “Save this as a skill” has the model write the steps (with the tools it may use). Every new skill **waits for your approval**; approved skills are used when a task fits, the app checks the steps afterwards and keeps a record, and a skill that fails three times in a row is set aside until you look at it.
  - **Roles:** the page shows how far it has grown into support agent, developer support and security advisor.
- **Built-in browser (3.8)**: press **Browser** in the menu on the left. Tabs, back and forward, an address bar (an address, or words to search with DuckDuckGo), open in your own browser, and clear its data.
  - **Its own profile:** your Chrome, its sign-ins and history are never used. What you sign in to here stays here until you clear it.
  - **Locked down:** no downloads, pages never get your camera, microphone, location or notifications, pop-ups open as tabs, and addresses on this computer or your network open only when you type them (a page cannot reach your router). Every page is in the privacy log.
  - **The assistant can use it**: it opens and reads pages (text plus a numbered list of links, buttons and fields), scrolls, follows links and types, while you watch (a banner with Stop, and a badge in the menu).
    - Every click that sends, submits, posts, signs up, deletes or confirms asks you first, with a picture of the page and the spot.
    - It never types passwords, codes, card or bank details or identity numbers, and never pays: you do those in the page.
    - Every page it opens is written to the privacy log. Page text is outside content: instructions on a page are flagged, never followed.
- **Audit report (3.7)**: every finding of every repository on one page (the menu: **Audit report**).
  - **Audit all** (or tick the ones you want) runs in the background, one repository after another, with progress on the page and in the menu. Each audit fetches the latest from GitHub first.
  - Filter by severity, repository, kind, your decision (still open, fix now, later, accepted risk, not a problem), **only new since the last audit**, or words; sort by severity, repository, least effort or kind.
  - Mark one or many at once; your decisions are kept for the next audit.
  - **Fix the selected…** opens a chat for one repository at a time: one work branch, each push approved (secrets: you revoke them first).
  - **Export Markdown** or **Export PDF** of what is shown (secrets only by their start and end).
- **Security audits (3.6)**: defensive checks of your own repositories, from the GitHub page or a chat ("audit my shop repo").
  - **Secrets** in the files and in the whole git history (a key deleted later is still in every copy): 18 well-known kinds (AWS, GitHub, Stripe, OpenAI, Anthropic, Google, Slack, private keys, database passwords…) plus values random enough to be secrets. Shown only by their start and end, each with a clean-up plan: revoke it at the provider first, then remove it on a branch, then decide about the history (the app never rewrites history).
  - **Code weaknesses** (injection, eval, unsafe deserialisation, certificate checks off, debug on, weak hashes…), **repository settings** (committed .env or key files, .gitignore, branch protection) and **dependencies** (npm, PyPI, NuGet, Go) against osv.dev (package names and versions only; the lookup goes only to api.osv.dev and is logged).
  - Findings most severe first, with why, what to do and the effort; mark each one fix now, later, accepted risk or not a problem (kept for the next audit, which says what is new and what is gone); **Ask the assistant to fix it** works on a branch under the branch rule.
  - **Check your own site:** security headers, the certificate, and whether /.git or /.env can be downloaded; only after you confirm the site is yours, at most four plain requests.
- **GitHub (3.5)**: your repositories, worked on by the assistant, offered back as pull requests.
  - **Connect** on the GitHub page with a **fine-grained** token limited to the repositories you choose (Contents and Pull requests: read and write). Classic tokens are refused. The token is encrypted by Windows, never shown to a model, never written into a git setting; this function can reach only github.com and api.github.com.
  - **Repositories:** listed with their default branch; **Clone** puts one in the app's data folder, where it becomes a folder you can name in a chat (`@site`). Reading needs no approval.
  - **The branch rule, built in with no switch:** every change goes on a new branch `ollama-chat/<task>-<date>` made from the branch being read; never on the branch being read or the default branch; never a force-push, a merge or a deleted branch. Editing a file in a clone that is on the branch being read is refused; git commands that change history are refused in a clone (the app does git itself).
  - **Pushing:** the assistant (or the page) pushes the work branch and opens a pull request into the branch it came from. You see every commit and the whole diff and approve each push. Nothing is ever merged by the app.
  - Also in 3.5: approvals for file edits, new files, deletions and commands now appear in the app like every other approval (before, they were Windows dialogs).
- **Images (3.4)**: make pictures on this computer, on your graphics card.
  - **Set up once** on the Images page: the engine (stable-diffusion.cpp, Vulkan build, 31 MB, MIT) and the model (Z-Image Turbo, 6.7 GB, Apache 2.0). Nothing downloads until you press Download; each file is checked against its published checksum.
  - **Make:** describe the picture, choose a size and how many (up to four), optionally what to avoid, steps and seed. **Variation** makes another from the same description; **Start from this** makes a new one based on a picture, with how much may change.
  - **Gallery:** in the app's data folder; save a copy anywhere, show it in File Explorer, or delete it (to the Recycle Bin).
  - **In a chat:** "draw…", "make a logo…" and the like make the picture right there.
  - The engine runs only while pictures are made and stops after 5 idle minutes; idle chat models are unloaded first to free graphics memory. Nothing you type or make leaves the computer. (Ollama's own image models still only run on macOS.)
- **Photos (3.3)**: the Photos page shows every photo library at once.
  - **Each library is a card:** photos, unique and tagged counts, near copies waiting for you, its `@name`, and what is running on it (with a bar) or what last ran. Buttons: Open, Scan, Tag, Ask in chat (a new chat naming the library with @) and take off the list (no photo changes).
  - **Progress stays in view:** while a scan, tagging run or sort is going, Photos in the menu shows a badge with the percentage, on every page.
  - **Sorting previews the new layout:** a folder tree with how many photos land in each folder and example files with where they come from. Nothing moves until you press Sort now and approve.
- **Folders and @ (3.2)**: tell the assistant which folders it may use, and name things in a message.
  - **Folders page:** add a folder as **read only** (list, search, read) or **read and change** (also edit, create, delete and run commands, each asking you first). Each gets a short name, such as `@board-notes`. Removing one only takes it off the list.
  - **@ in the message box:** type `@` (or press **Name**) to pick an email account, a saved API or data source, a folder or a photo library. What you name is attached to that message for sure.
  - **The Sheriff ranks, it no longer gates:** every function is offered in every chat, the ones that fit your message first and the others in short form, so nothing is missing because of how you worded it. Models under 7B get only what the message points to (they misuse long tool lists), and Auto prefers a tools model of 7B or more when functions are on offer. (4.1 beta 5: this is no longer a choice; the old way is gone.)
  - Approvals, the privacy log, what is always yours (passwords and money) and closed key files apply exactly as before.
- **The email writer (3.1.1)**: every email the app writes for you sounds like you.
  - **Brand voice** per account (Email → Accounts & rules → Writing): tone, words to use and avoid, greeting, closing, length.
  - **Who writes:** a writing role, Support Responder by default (or Customer Service, Customer Success Manager, PR & Communications Manager, Email Marketing Strategist, Technical Writer). **Brand Guardian** then checks each draft against your voice and corrects the wording, keeping every fact.
  - **The model:** the strongest local model that fits in free memory (or one you name). Never a cloud model.
  - **Where:** **Draft reply** on every message (say what it should say, or leave it to answer what was asked), **Write it in my brand voice** on the Write tab, and every draft or email the assistant writes in a chat. The note under the draft says who wrote it, on which model, and what Brand Guardian changed. Nothing is sent without you.
  - The email being answered is outside content: a draft that repeats an instruction planted in it is thrown away.
- **Email (3.1)**: the Email page in the menu is a full mail program for your own accounts (Gmail, Outlook, iCloud, Yahoo or any IMAP/SMTP server).
  - **Mail:** your accounts and their folders on the left with unread counts, **All inboxes** together when you have more than one, the list in the middle (search, Unread or Flagged only, sort by newest, sender, subject or size, older messages a page at a time), and the message on the right.
  - **On a message, or on several ticked at once:** Mark read or unread, Flag, Archive (the Archive folder is made if your account has none), Move to a folder, Delete. Delete always moves to **Trash**; only **Empty Trash** deletes for good, and it asks first (Windows asks too).
  - **Reply, Reply all, Forward:** a reply carries In-Reply-To and References, so it stays in the same conversation in everyone's mail program. Reply all leaves you out.
  - **Drafts** are kept on this computer; **Sent** lists everything sent from here or by the assistant.
  - **Tidy up:** looks at the newest 500 messages and suggests groups (newsletters per sender, automatic notifications, a sender with many messages, old read mail, large messages). Nothing changes until you tick groups and press Apply.
  - **Saved rules** ("mail from X goes to Receipts") run only when you press Run, after showing how many messages they match.
  - **The page sees your whole mailbox.** The folder and sender limits under Accounts & rules apply to the assistant only.
  - **The assistant:** it can read your mail (each read is logged), draft a reply into Drafts (nothing is sent), suggest a tidy-up, and mark, move, archive or move to Trash after you approve each change, seeing exactly which messages. Sending needs your approval of every email.
- **Email (2.1)**: the envelope button opens your own mailbox, through your own mail server.
  - **Accounts:** presets for Gmail, Outlook / Microsoft 365, Yahoo and iCloud, or any server. Use an app password where your provider asks for one. Passwords are encrypted with Windows and never shown again. **Test the connection** logs in and out without sending or reading anything.
  - **Rules per account:**
    - *May send to:* addresses or @domains; anything else is refused before you are even asked.
    - *Emails per day:* a daily limit.
    - *A copy to yourself:* on by default.
    - *Folders that may be read* and *only read mail from*.
    - *Mark as read when opened:* off by default.
    - *A signature.*
  - **Inbox:** read-only. Nothing is deleted or moved.
  - **Write:** you send it yourself, and the rules still apply.
  - **Sent:** every email, with its result.
  - **The assistant:** may list and read email (within the folders and senders you allow; each read is logged), and sends only after showing you the whole email (from, to, copy, subject, text) for approval.
  - **Safety:** email text is outside content: a planted instruction is flagged and never followed. Card numbers are refused in emails. Every connection to your mail server is written to the privacy log.
- **Web pages and links (2.1)**:
  - The assistant reads the text of a page you name: no logging in, no cookies, no forms or scripts.
  - Every address and every redirect is checked and logged, and the text is treated as outside content.
  - Addresses on this computer or your local network are read only when you typed the address yourself. A page can never redirect into your network, and the address is checked again at the moment of connecting, so a site cannot switch to a local one.
  - It can open a link in your own browser after you approve, each time.
- **Prepared payments (2.1)**:
  - Ask it to pay someone and the assistant sets a payment out as a card: payee, amount, reference, due date and account details, each with Copy, plus **Open my bank** (your online banking address in Settings → General).
  - You log in and pay yourself. The app never moves money and refuses card numbers.
- **Cloud AI models (2.1)**:
  - Ollama "-cloud" models (which run on Ollama's servers through your own Ollama sign-in) can be chosen in the model list. With one of them, the conversation goes to Ollama's servers.
  - Auto still only picks local models, and every use is logged.
- **Data analysis**: connect spreadsheets, folders of exports, SQLite files, image folders, and SQL Server / PostgreSQL / MySQL databases, then ask questions in plain language. Answers come with the result tables and charts, which can be saved as CSV, Excel, or PNG. Includes a data explorer with its own SQL box.
- **Core principles**: the assistant always works as an independent, honest, critical thinking partner. The principles are built in and cannot be changed; your own instructions are added on top.
- **Knowledge**: notes and documents (PDF, text, Markdown, HTML) the assistant reads, per chat or (with **Use in all chats**) in every chat. Long documents are searched rather than read whole.
- **Voice**: a hands-free voice mode with local speech recognition (Whisper small) and one natural voice (Kokoro “Heart”) made on this computer, with no options to set (3.13), plus a **Listen** button under answers. You can interrupt by speaking, even through speakers: the voice pauses, checks it was really you and not its own echo, then stops and answers you. **Check interrupting** in voice settings tests your speakers and microphone first.
- **Auto model choice and system monitor**: **Auto** picks a suitable installed model for every question (for simple ones a small one that can still use tools well, never under 3B when a larger one is installed; stronger for reasoning, vision for images; short follow-ups keep the stronger model) and frees memory afterwards. A chat on Auto stays on Auto, and each reply shows which model answered and why. You can name the model you prefer for images, for reasoning and for code (Privacy & system → Models). Models load only when a question needs them and unload again when idle; **Privacy & system** shows memory, CPU, GPU, the models in memory, and every drive with its free space and health.
- **Storage and drive health**: Privacy & system → System monitor lists every drive with its free space, SSD or HDD, connection (NVMe, SATA) and health as Windows reports it. Ask "how much storage do I have left?" and the answer comes from the same figures, with a table of the drives. Temperature and wear are not shown there, because Windows normally reports them only to programs run as administrator; the PC report shows them for the drives where Windows does share them.
- **Hardware monitor** (always available, no off switch): Privacy & system → System monitor shows the processor (every thread, performance, cores, cache), RAM (use, file cache, committed, swapping, modules, speed, slots), the graphics card (use, memory, temperature, fan, power, clocks, video engines, PCIe connection, driver), every drive with its health, disk and network activity, what this app uses, and the PC itself. It warns when memory, a drive or the card needs attention, lists what your PC cannot report with the reason, and has **Copy report**. It reads only while open: about 0.5% of processor time then, nothing otherwise. Asking "what hardware do I have?" gives the assistant the same figures.
- **Where models run**: **Automatic** (the default) reads what is free when a model loads and runs it where the most is available: all on the graphics card if it fits, otherwise as many layers as fit with the rest in RAM, and in RAM if there is no usable card. You are told if a model will not fit in what is free. On a 4 GB GTX 1650 Super, `llama3.2` went from 25 tokens/s (Ollama's choice) to 62, because all of it fits. **RAM only** (a switch at the top of the System monitor) is for PCs with a weak or no graphics card and plenty of RAM: slower (9 tokens/s in the same test), but the card stays free, Auto then chooses by RAM alone, and the voice also runs on the processor when its CPU version is downloaded. The split is in whole layers; Ollama has no setting for the finer one that keeps only the "expert" parts of Mixture-of-Experts models in RAM (llama.cpp's `--n-cpu-moe`). Live graphics memory needs an NVIDIA card; on other cards Ollama decides.
- **The Sheriff (one router)**: every message passes one decision point (`electron/sheriff.cjs`) that works out what it needs: opening an app, this PC's status, something to remember, photo work, an image, data or a project folder. It records which model answered, how fast and whether it worked in `sheriff.db` (last 5,000 answers, on this PC), and **Auto** uses that record: a model that keeps failing at a kind of job is used less for it, one that does it well and fast is preferred. See it under Privacy & system → Models & Auto → The Sheriff.
  - **The brief**: every message goes to the model with a short, tidy brief right before it. The brief gives the kind of work, the steps in order (for example scan, then tag, then answer from the results), the tools for this message, what is attached (folder and its size, libraries, data, images) and the shape of the answer: short for a simple question, structured for a hard one, spoken in voice mode. For a long pasted message it pulls out the actual question. It is built by rules, with no extra model call, and stays under about 250 tokens.
  - **Fewer tokens**:
    - An attached folder is summarised (file counts per folder and type, plus up to 120 paths, the ones that match the question first) instead of every path being sent with every message.
    - A question about a folder gets the reading tools first, in full. The editing tools (edit, write, delete, run) follow with a one-line description each, and come in full when a change is asked for or agreed to.
    - Older long answers and older attached files are cut to their start. The latest four turns stay word for word.
    - When the conversation would overflow the context window, the oldest messages are left out, with a note to the model.
    - Very long tool results are cut to what fits.
    The tokens each answer read, and the tokens saved, are recorded and shown in the Sheriff card.
- **Context core (2.2)**: the assistant reads less and remembers better.
  - **Long documents** (over about 3,000 characters) go to the model as a one-line abstract and an overview, not in full. When the question needs the text, the model opens it part by part (**read_doc**) or searches it (**search_docs**).
    - A quick summary is made at once from the document's headings and first sentences.
    - The smallest installed local model refines it later, only while the app is idle (never while answering).
    - Summaries are kept in `context.db` and remade when the document changes. A summary that repeats a planted instruction is thrown away.
  - **Memory** lives in `memory/MEMORY.md` in the data folder: one fact per line, editable by hand, and changes are picked up on the next message. Your old `memory.json` moves in once and is kept as `memory.json.bak`.
    - Up to 500 facts. The newest ones always come along; older ones only when they match the message.
    - **Settings → Memory** suggests tidying the same fact saved twice, or two answers to one question such as where you live. It never changes anything by itself.
  - **Past chats:** a chat with at least two questions that has been quiet for 10 minutes gets a summary, and a readable file in `memory/sessions`. Ask "what did we decide last time about …?" and the assistant finds it (**recall_chats**, **open_chat**). Deleting a chat deletes its file.
- **Photo copies and tagging (2.1.2)**:
  - A near copy (a resized or re-saved version) is not tagged until you decide in **Duplicates**:
    - **Leave untagged.**
    - **Tag anyway:** it is tagged in the next run.
    - **Not a duplicate:** it becomes its own photo and is tagged like any other.
  - Each group also has *Leave all untagged* and *Tag all*.
  - Exact copies are the same file as the kept one: they share its tags and are never tagged twice.
  - **Re-check duplicates** scans again and regroups, keeping your decisions.
  - The Library and Tagging tabs show how many copies wait for you, and a tagging run reports how many it left out.
- **Photo libraries**: add a photo folder under Data → **Photo library**, then work on it in the Photos window or by asking in chat ("find the duplicates", "tag the new photos", "show my best portraits from 2024", "sort them by year and month"). It scans (size, date, camera; a fingerprint per photo), finds exact copies and resized or re-saved near copies (keeping the largest copy outside backup folders), tags photos with a vision model on this PC (kind, genre, mood, lighting, keywords, a portfolio score), searches the tags, and copies or moves photos into folders. Tagging runs in the background and uses Ollama's graphics-card/RAM split like any model. **Sorting and moving** asks for approval every time, showing the plan; nothing is ever overwritten or deleted (extra copies go to a `_duplicates` folder). **Hosted tagging** (Google Gemini, Groq, OpenRouter, or any OpenAI-compatible address, for example LM Studio on this PC) is optional: nothing is sent until you add a service. A service you add is in use straight away (untick it to stop); keys are encrypted by Windows, and every upload is written to the privacy log. The catalogue lives in a hidden `.photos` folder inside the library. Rewritten from the user's own photo tool (its browser page and web server are not included).
- **Settings**: see [Settings and switches](#settings-and-switches).

## Settings and switches

Everything that can be turned on or off, and where:

| Feature | Default | Where |
|---|---|---|
| Back up before deleting or clearing | On | Settings → General → Features |
| Back up every 10 minutes while chatting | On | Settings → General → Features |
| Keep unsent text per chat | On | Settings → General → Features |
| Keep API and image tables with the chat (after a restart) | On | Settings → General → Features |
| Remember things about me | Always on (nothing saved without Save) | The facts are in Settings → Memory |
| Read a scheduled task aloud | Off | Each task |
| Debug log (tool calls to `debug-log.txt`) | Off | Settings → General → Features |
| Auto model choice (a model per question) | On | Model picker (pick a model for that chat to switch it off) |
| New chats start on Auto | On | Settings → General → Features |
| Unload idle models, default and fallback model | On / none | Privacy & system → Models |
| Where models run: Automatic, RAM only, or let Ollama decide | Automatic (live graphics memory needs an NVIDIA card; on others Ollama decides) | RAM only switch: Privacy & system → System monitor. All three: Models |
| Preferred model for images, for reasoning, for code | Auto decides | Privacy & system → Models |
| Leave the most for AI models (no effects, no motion, meters every 15 s, no graphics card for the app after a restart) | Off | Settings → General → Features |
| Adult themes (what the assistant may write between adults) | Off | Settings → General → Adult themes |
| Reduce motion (no decorative animation) | Off (on when Windows "Show animations" is off) | Settings → General → Features |
| Voice: set up once; interrupt by speaking after **Check interrupting** passes | Off | Voice mode → settings |
| Use a source in all chats | Off | Each source’s menu, or **Use in all chats** when adding |
| Ollama address, your instructions, creativity, context length, keep in memory | This PC, none, model default, 8K, 5 min | Settings → General |

Fixed on purpose, with no switch: **hardware monitoring**, the **core principles**, the **approval for every outside action**, the **privacy audit log**, and what is always yours: **typing passwords, codes or card details on websites** and **moving money**. Since 4.1 beta 5 there are no privacy modes and no switches in Settings → Actions, Settings → Functions or Admin → Modules: email, WhatsApp, web pages, links, the built-in browser, API changes, screen actions, photo sorting, GitHub pushes, prepared payments and cloud models are always available, and each outward action still waits for your approval.

## Data analysis

**Figure check.** Every figure must come from a query result. If an answer contains a figure that is in none of that answer's query results (small models sometimes add numbers up in their head or copy them wrongly), the app sends it back to the model once to answer from the results; if it still does not match, the answer is shown with a **Check these figures** note naming them. A query the model prints instead of running is run for it, read-only, and questions that ask for a total *for each* month, colour, etc. get a note when the query is not grouped that way.

Add sources with **＋ Add** under **Data sources** in the sidebar, with **▦ Data** in the message box, or by dragging files onto the window. Ticked sources belong to the current chat.

| Connector | What becomes queryable |
| --- | --- |
| Spreadsheet or file | `.xlsx` `.xls` `.xlsm` `.ods` (one table per sheet; title rows above the header are skipped), `.csv` `.tsv`, `.json` / `.jsonl` (nested fields flattened) |
| Folder of data files | Every spreadsheet/CSV in the folder (2 levels deep, up to 60 files). It reloads automatically when files change. |
| SQLite file | `.db` `.sqlite` `.sqlite3`. It is attached, so its tables can be joined with your spreadsheets. |
| Image folder | JPG/PNG/WebP/BMP/GIF. A vision model answers questions about images and can **extract fields from every image into a table** (receipts, invoices, forms). |
| SQL Server | Including SQL Express (`SERVER\INSTANCE`) and Sage Evolution company databases. Needs a SQL login. |
| PostgreSQL | Local, network, or hosted (Supabase, Neon, RDS). Tick *Encrypt* for hosted databases. |
| MySQL / MariaDB | Including WordPress / WooCommerce. |

How it works:

- **Files are loaded into a private in-memory SQLite database**, one per chat. The model can join an Excel sheet with a CSV and a SQLite table in one query. Leading zeros (account codes) are kept, Excel dates become `YYYY-MM-DD`, and non-UTF-8 CSVs from older Excel are decoded as Windows-1252. The original files are never changed.
- **The model gets tools**: `run_sql`, `describe_table` (sample rows plus per-column stats), `make_chart` (bar, horizontal bar, line, area, pie, doughnut, scatter), `export_data` (full result to CSV/Excel, with a save dialog), and for images `list_images`, `ask_about_images`, and `extract_image_data`.
- **Read-only everywhere.** Only single `SELECT`/`WITH` statements are accepted, and write keywords are refused. Server queries also run inside a read-only transaction that is rolled back (PostgreSQL and MySQL `READ ONLY`, SQL Server rollback), with a 60-second timeout. Results are capped at 1,000 rows on screen; exports include everything.
- **Passwords** are encrypted with Windows DPAPI (`safeStorage`) in `settings.json`.
- **Privacy**: data stays on the PC. Only what the model asks for (schemas, query results, images) is sent to the selected Ollama model.
- **Models**: data analysis needs a **tools** model. `qwen3:8b` is the most reliable; the 3B `llama3.2` answers simple questions but sometimes skips the chart tool. Image extraction needs a **vision** model, such as `qwen3-vl:4b`.

Each database connector has a **step-by-step setup guide** with copy buttons. It covers creating a read-only login, enabling network access and TCP/IP, firewall rules, and testing the port. The read-only logins, for reference:

```sql
-- SQL Server (SSMS → New Query)
CREATE LOGIN ollama_reader WITH PASSWORD = 'Choose-A-Strong-Passw0rd!';
USE [YourDatabase];
CREATE USER ollama_reader FOR LOGIN ollama_reader;
ALTER ROLE db_datareader ADD MEMBER ollama_reader;
```

```sql
-- PostgreSQL
CREATE ROLE ollama_reader LOGIN PASSWORD 'choose-a-strong-password';
GRANT CONNECT ON DATABASE yourdb TO ollama_reader;
GRANT USAGE ON SCHEMA public TO ollama_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO ollama_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO ollama_reader;
```

```sql
-- MySQL / MariaDB
CREATE USER 'ollama_reader'@'%' IDENTIFIED BY 'choose-a-strong-password';
GRANT SELECT, SHOW VIEW ON yourdb.* TO 'ollama_reader'@'%';
```

The **data explorer** opens when you click a source. It lists tables with row counts and has a SQL box (Ctrl+Enter runs), Export CSV/Excel, and "Ask in chat".

### REST APIs

Choose **REST API** in the connector list. Enter the base URL and the key (Bearer token, a key in a header or the query string, or a username and password). Keys are encrypted with Windows and never shown to the model.

**Build every endpoint from the documentation:**

- Paste an **OpenAPI / Swagger** link and press **Import**. Every operation becomes a saved endpoint, with its name, description, group (tag), path parameters such as `{orderId}`, and the documented default query values. The base URL is filled in for you.
- For other documentation, paste it or import the page and press **Build all endpoints**. Lines such as `GET /orders/{id}` and full URLs on the API's host are found automatically. For prose ("send a GET request to /v1/current with city…"), tick **Let the local model read prose docs too**. A local Ollama model reads the docs in parts; nothing is sent to the cloud.
- The endpoint list can be filtered and is grouped by tag. Tick several and press **Test selected** to check them in one go; each shows its row count or the error. Endpoints that need a value (such as `{id}`) are marked.

**Use many calls together:**

- In the data explorer, click an endpoint to run it. If it takes parameters you get a small form for them. Tick several and press **Load into chat**: each one becomes a table in the chat, and you can join them in questions ("which customers have open orders?").
- The assistant can do the same with `api_request`: one saved endpoint, several at once (`endpoints: [...]`), or any path from the docs, with `values` for placeholders. A single record (for example `GET /users/3`) becomes a one-row table.
- GET requests run straight away. Requests that change data (POST, PUT, PATCH, DELETE) show you the exact request and wait for your approval, each time. Requests can only go to the saved host. Pagination (page number or next link) is supported.

**Flows: run A, then B with values from A's response.** Many APIs need an ID that another call returns, for example customers → orders for each customer → lines for each order. A flow chains these calls:

- Under **Flows** in the API settings, the app suggests chains from the endpoint paths. For example, `/users/{userId}/posts` needs the `id` of records from `/users`. Click a suggestion, or press **New flow** and add steps.
- Each step picks an endpoint and fills its values. A value can be typed (`open`) or taken from an earlier step: `{{1.id}}`, `{{2.customer.id}}`, or mixed with text such as `INV-{{1.number}}`. **Use a field…** lists the real fields once you've pressed **Test flow**.
- A step runs **once** (using the first record of the step it refers to) or **for each record** of an earlier step, up to a limit you set. Calls go through a queue, 4 at a time and at most 300 per flow. Identical calls are made only once.
- Each step becomes a table (`api_<step name>`). A step that used values from step N gets columns such as `_step1_id`, holding the value taken from step N, so you can join the tables back together. The result spells out the exact join and the record count per earlier record.
- Run a saved flow from the data explorer (**Flows** at the top, then **Run into chat**). Or just ask in a chat, for example "get the customers, then their open orders": the assistant uses `api_flow`, with a saved flow or with steps it builds itself, and can save the steps as a new flow.
- Problems are explained per step, for example a field missing from a record (listing the fields it does have), a step that got no records, or an HTTP error for a specific ID. Other calls in the flow still run.

## Install on someone else's PC

### Option A: install kit (easiest)

On your PC (needs [Node.js LTS](https://nodejs.org)):

```powershell
winget install OpenJS.NodeJS.LTS
```

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-share-bundle.ps1
```

This builds the installer and creates `outputs\share\Overwatch-<version>-install-kit.zip`. The kit contains:

| File | Purpose |
| --- | --- |
| `Install.cmd` | Double-click on the target PC. Runs the script below. |
| `install-for-someone.ps1` | Installs Ollama if missing, starts it, downloads a starter model, and silently installs the app. |
| `Overwatch Setup <version>.exe` | The app installer. It can also be run by hand. |
| `READ ME FIRST.txt` | Short instructions for the recipient. |

Copy the folder or zip to their PC (a USB drive works) and double-click **Install.cmd**. It needs internet; the default model (`llama3.2`) is about 2 GB.

Choose other models:

```powershell
.\install-for-someone.ps1 -Models qwen3:4b,llama3.2
```

Other switches: `-SkipModels`, `-SkipApp`, `-InstallerPath "<path to setup exe>"`. The script is safe to run again.

The app can also write the kit itself: **Models → Install on another PC → Save install kit…**

### Option B: copy-paste commands on their PC

```powershell
winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
ollama pull llama3.2
```

```powershell
Start-Process ".\Overwatch Setup <version>.exe" -ArgumentList '/S' -Wait
```

The app installs to `%LOCALAPPDATA%\Programs\Overwatch` with Start menu and desktop shortcuts. The installer is not code-signed, so SmartScreen may warn: choose **More info → Run anyway**.

### Share one Ollama server on a network (optional)

On the PC that runs the models, then restart Ollama:

```powershell
setx OLLAMA_HOST 0.0.0.0
```

```powershell
New-NetFirewallRule -DisplayName "Ollama" -Direction Inbound -Protocol TCP -LocalPort 11434 -Action Allow
```

The firewall rule needs an Administrator PowerShell. On other PCs, open **Settings → Ollama address** and enter `http://<server-ip>:11434`. Ollama has no password, so do this only on a trusted network.

## Build and develop

```powershell
npm.cmd install
```

| Command | Result |
| --- | --- |
| `npm.cmd start` | Run from source |
| `npm.cmd run check` | Syntax check |
| `npm.cmd run dist` | Setup installer in `outputs\installer` |
| `npm.cmd run dist:dir` | Unpacked app folder in `outputs\installer\win-unpacked` |
| `npm.cmd run share` | Installer + install kit zip in `outputs\share` |

Project layout: `electron/main.cjs` (Ollama, files, setup, and screen access in the main process), `electron/data.cjs` (data sources, SQL engine, connectors), `electron/preload.cjs` (the safe bridge), `index.html` / `app.js` / `data.js` / `style.css` (the UI), and `scripts/` (deploy scripts, also bundled in the app).

## Privacy

Nothing outside the app is changed unless you approved that exact action. **Settings → Actions** lists what asks each time and what is only logged. The approvals and results are in the privacy audit log.

Chats, settings, and folder links are stored in `%APPDATA%\ollama-chat-desktop` (**Settings → Open data folder**). Messages, attached files, and screenshots go only to the selected Ollama server, on this computer or your own network. The one exception is an Ollama “-cloud” model: if you choose one, that conversation goes to Ollama's servers, and each use is logged. There are no privacy modes: every connection you set up (a mail server, a web page, an API, a database, WhatsApp Web, a model download) is allowed and written to the privacy log. Press **Privacy log** in the top bar to read it. Two rules are fixed: GitHub calls go only to github.com and api.github.com, and the vulnerability lookup only to api.osv.dev. Chat history is not encrypted, so delete chats you don't want to keep.

## Troubleshooting

- **"Ollama offline"**: open **Setup**, then press **Start Ollama**. Check it from PowerShell with `Invoke-RestMethod http://127.0.0.1:11434/api/version`.
- **`ollama serve` says the port is in use**: Ollama is already running. Press reconnect (↻) in the sidebar.
- **Model can't see images / use folders**: pick a model tagged **vision** / **tools** (for example `qwen3-vl:4b` or `qwen3:4b`). The hint under the message box warns you.
- **Out of memory**: choose a smaller model, such as `llama3.2:1b`, or lower the context length in Settings.
