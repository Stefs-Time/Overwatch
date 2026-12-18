# Plan 4.0 — refocus the app (Ollama Chat, now Overwatch) on the assistant you actually want

## The goal, in one line
A local AI assistant you can **ask questions** about your photos, mail, PC, code and documents, that **does the
work** in each of those areas, and that **acts for you only after you approve**.

## The problem today
The app grew by features, not by goals: 40+ engine modules, ~19k lines, about 12 pages, a 283-agent roster, a
command centre, a dashboard, panels and modes. Each piece works, but you can't find or use most of them, and
none of them answers "what's in my photos / mail / PC?" The photo sorter is the clearest example: the engine is
strong, but the screen isn't usable.

## The new shape: one Ask box plus 8 desks
- **Home is an Ask box.** You type a question like "photos of Sarah from 2023", "who haven't I replied to?",
  "why is my PC slow?" or "what does repo X do?". The answer comes back with links to the items it used, and
  you click through to see them.
- Under the Ask box, each desk shows a **"Needs you" card**: approvals waiting, follow-ups due, warnings.
- **The 8 desks** (the left menu):

| Desk | What it does |
|---|---|
| **Photos** | Browse, tag, catalogue, find duplicates, clean up, and sort into per-person/date/theme folders |
| **Mail** | Sort, clean up, draft replies, track follow-ups, manage rules |
| **PC** | Hardware and software monitor, warnings, daily/weekly report |
| **Code** | Write, document and review code in your folders or repositories |
| **Create** | Generate images (and video, if your card can handle it) |
| **Documents** | Analyse uploaded images and documents; writing, spelling and flow checks; testing systems and sites |
| **Business** | Your databases and APIs: invoices, customers, helpdesk, trends per application |
| **Actions** | One approval queue for everything outward: send mail, website steps, WhatsApp replies |

- **Settings** holds models, privacy, backups and the rest of the advanced options.

## What gets removed or hidden

| Item | Decision | Why |
|---|---|---|
| Agency (283 specialists, picker, agents.js) | **Remove** | Replaced by 8 fixed desk roles. It adds choice without results. |
| Command centre: KPI cards, model mesh, task queue | **Remove** | Home becomes Ask plus "Needs you". |
| Dashboard charts | **Remove** | Same reason as the command centre. |
| Ultimate layout and Panels menu | **Remove** | Same reason as the command centre. |
| Plan / Recommend composer modes | **Remove as modes** | Multi-step work goes through the Actions queue. |
| Energy per answer | **Remove** | It measures NVIDIA cards only; your Arc B580 never shows a value. |
| Weather | **Remove** | Off-goal. |
| Roadmap page in Settings | **Remove** | Replaced by this plan. |
| GitHub audit pages, Reports page | **Merge into Code** | One place for code work. |
| PC privacy check, hardware page, GPU split | **Merge into PC** | GPU split stays in Settings → Models (advanced). |
| Learning agent page | **Hide** | It keeps working in the background; lessons can be viewed from Settings. |
| Built-in browser page | **Hide as a page** | It stays as a tool for Actions and Documents (site testing). |
| Voice | **Keep, no options** (3.13) | Whisper small and one Kokoro voice, set up in one step; Windows voices removed. |
| Docs sprawl (AUDIT, OPENJARVIS-REVIEW, PLAN-3, ROADMAP, UAT, MODEL-PROMPTS) | **Consolidate** | Down to README, PLAN-4, CHANGELOG and tests/README. |

Nothing removed touches your data. Chats, images, mail rules, photo catalogues and backups all stay.

## What changes, and how

### 1. The "Ask" engine (the core of "a tool I can question")
- **Shared local index** in one SQLite file covering photos (tags, people, camera, date), business data (schemas and saved views; live queries for numbers), mail (headers,
  summaries, follow-up state), PC (readings, installed software, events), code (repos, files, summaries) and
  documents.
- **Search:** full-text search plus local embeddings (Ollama `nomic-embed-text`, which you download yourself;
  it is never auto-downloaded).
- **One query tool per desk.** The model answers only from what those tools return, and cites each item, which
  you can click. If nothing is found, it says so instead of guessing.

### 2. Photos
Two kinds of folder go in, and each is handled differently. Originals are never changed: tags, faces and
descriptions live in the catalogue, and any sorting is a preview → approve → undo step.

**Already built (3.11):** exact copies (SHA-1), near copies (64-bit difference hash, keeper-centred groups),
tagging with a fixed vocabulary (kind, genre, lighting, mood, treatment, composition, technical quality, portfolio
score, mature flag), screenshot and phone hints from the file itself, RAW reading.

**A. The unsorted folder** (memes, random photos, screenshots, downloads)
- When you add it, it is marked **Mixed**. The first pass sorts every file into a **kind**: photo of people,
  photo (no people), **meme** (picture with caption text laid over it, or an image macro), screenshot, document or
  receipt, artwork or graphic, other. Memes and screenshots are spotted from the file first (name, size, no camera,
  text over the picture), and the vision model only decides the unsure ones.
- Each file then gets tags for its kind (for photos: genre, place, mood; for memes: topic and the text in it) and a
  one or two sentence **description**.
- **Sort it:** a suggested folder layout (for example `Memes`, `Screenshots`, `Photos/2023`, `Documents`) shown as
  a preview with counts; you change it, approve it, and can undo it.

**B. Your shoot folders** (laid out as `Model Name/Date/…`)
- When you add the folder, the app reads the layout and shows what it understood: "142 models, 1,380 shoots,
  2016–2026". You confirm the pattern once (or fix it, for example a folder named `Sarah & Tom`). Each photo then
  carries **person** and **shoot date** from where it sits, before any AI runs.
- **Faces (learning to group):** local face detection and recognition (OpenCV YuNet + SFace, Apache-2.0, ONNX, on
  the CPU; nothing leaves the PC).
  - In each model's folders, the face that appears most is taken as that model, so the folder names teach the app
    what each person looks like. Odd ones out (a second model, a makeup artist, a mirror) are set aside.
  - Each person gets a reference set from their confirmed faces. Faces elsewhere (other models' shoots, the
    unsorted folder) are matched to it: sure matches are tagged, unsure ones go to a **"Is this Sarah?"** queue,
    and faces nobody has named are grouped into **"Who is this?"** clusters you can name once.
  - Every confirm or correction is added to the reference set, so matching gets better the more you use it.
- **Within each shoot:** genre (the existing vocabulary), and **quality** from two sides: technical (sharpness
  measured on the face or the whole frame, exposure clipping, motion blur, eyes cut off by the frame) and the
  model's portfolio score. Each shoot gets suggested **picks** (best of the set) and **rejects** (soft, clipped,
  near-identical to a better frame).
- **Descriptions in context:** written with what is already known, for example "Sarah, studio shoot 12 March
  2024: seated portrait by window light, black-and-white, close-up, calm expression." Stored in the catalogue and
  searchable, so you can later ask "black-and-white window-light portraits of Sarah".

**Duplicates, exact and close**
- **Exact:** same bytes (SHA-1), anywhere across all libraries, including the same photo in the unsorted folder and
  in a shoot.
- **Close:** resized, re-exported, re-edited or cropped copies (difference hash, plus a second hash that survives
  colour changes), and a RAW with its own JPG counted as one photo.
- **Series:** frames from one burst in one shoot (taken seconds apart, nearly the same). These are not deleted as
  copies; the best frame is suggested as the pick.
- Shown side by side with "Keep this one". Nothing is deleted: extras go to a holding folder you empty yourself.

**Move photos by their tags (rules)**
- You make a rule in plain terms: *which photos* (any mix of person, shoot date, kind, genre, quality, picks or
  rejects, mood, keyword, camera, library) → *which folder* (one you pick, with an optional pattern such as
  `D:\Portfolio\{person}\{year}` or `Memes\{topic}`).
  Examples: "Picks with quality 4+ of any model → `D:\Portfolio\{person}`", "Memes → `E:\Memes`",
  "Screenshots older than a year → `Archive\Screenshots`", "Rejects → `_Holding\Rejects`".
- **Run a rule:** a preview first (how many photos, from where to where, the first thumbnails, any name clashes and
  how they will be solved, the space needed on the target drive). You approve; files are **moved** (on the same drive
  an instant rename, across drives a copy that is checked byte for byte before the original is removed).
- **Undo** puts every file back where it was, for every run, until you clear the history.
- The catalogue follows the files: tags, faces and descriptions stay attached after a move, so nothing is re-scanned.
- Rules are saved, can be run again on new photos, and can be shown by the Ask box ("move all of Sarah's picks to my
  portfolio" opens the same preview). A RAW and its JPG and any `.xmp` sidecar always move together.
- A rule never deletes anything and never overwrites a file of the same name.

**Browser and viewer**
- Filter sidebar: person, shoot, date, kind, genre, quality, picks, mood, keyword, file type, status. Click any tag
  and you see those photos at once.
- Thumbnail grid, a viewer with arrow keys, the description and tags beside the photo (all clickable), faces boxed
  with names, "Show in Explorer", multi-select actions (tag, confirm person, move, mark pick or reject).

**Running at your scale:** everything runs in the background, resumes after a restart, and can be paused. The file
pass (hashes, layout, faces) is fast; the vision pass (tags and descriptions) is the slow part, roughly 2–4 seconds
a photo on the B580, so about a day for 25,000 photos. It runs shoot by shoot, so the first models are usable
within minutes.

**Shoot reports: choosing what to post**
For every shoot (and on demand for any selection) the app writes a report you can open, print or save as PDF, all
made on this PC:
- **At a glance:** model, date, number of frames, how many usable, sets or looks found (outfit, location or lighting
  changes are grouped into "looks"), keepers per look, time span of the shoot.
- **Culling done for you:** each burst reduced to its best frame; soft, blinking, clipped or cut-off frames listed as
  rejects with the reason; near-identical frames folded together. You go from hundreds of frames to a short list.
- **Suggested posting set:** a ready selection (for example a 6–10 image carousel) chosen for **variety** (different
  looks, poses, framings: close-up, half-body, full-body) and **quality**, ordered so it opens with the strongest
  image. One click swaps any image for the next best of its kind.
- **Several platforms (decided):** each posting set is prepared per platform you switch on (for example Instagram
  feed 4:5 carousel up to 10, stories 9:16, X/Threads 16:9 or 4:5, Facebook, a website gallery), each with its own
  crop, size preset and caption length; the same pick gets one crop per platform.
- **Fit for where it goes:** for each pick, whether it crops well to 4:5 (feed), 1:1, 9:16 (stories, reels cover)
  with the suggested crop shown; whether it is marked mature, so you can keep those for the right platforms.
- **Not posted before:** the app remembers what you exported or posted, and warns when a pick (or a near copy of it)
  was already used.
- **Caption and alt-text drafts** in your style from the description and tags (model credit, location, mood), for
  you to edit. Posting itself only ever goes through Actions with your approval.
- **Export for posting:** the chosen set exported to a folder with a preset (long edge size, sRGB, sharpening for
  screen, optional watermark, metadata kept or stripped of location), named in order. Originals untouched.
- **Contact sheet:** every frame of the shoot small on one page, picks and rejects marked, for a quick review or to
  send the model (sending goes through Actions).

**Library reports**
- **Weekly:** new photos, shoots added, picks waiting to be posted, people not yet confirmed, duplicates found,
  space they take. Shows as a "Needs you" card and can be a scheduled task.
- **Per model:** shoots over time, best images per shoot, what has been posted, what has not, looks not yet used.
- **Archive health:** duplicates and space to win back, unreadable files, RAWs without JPGs and the other way, photos
  without a date, folders that do not follow the Model → Date layout.

**Best-practice defaults (decided)**
- **Originals are never edited.** All tags, people, ratings, picks and descriptions are written to the catalogue
  **and** to `.xmp` sidecars (standard Adobe/IPTC fields: keywords, person shown, rating, colour label for
  pick/reject, description), so Lightroom, Bridge, Capture One and Windows search see the same work. Can be switched
  off in the Photos module.
- **Ratings follow the photographer's convention:** 1–5 stars from quality and portfolio score, a green label for
  picks, red for rejects; your own star changes always win over the app's.
- **Sorting rules move files** (with preview, byte-checked cross-drive moves and full undo); "copy instead" is a
  per-rule option.
- **Everything learns from you:** every pick you swap, reject you rescue, person you correct and caption you rewrite
  is used to tune future picks, matches and drafts (stored locally, viewable and resettable in Admin).
- **Never deletes:** duplicates and rejects go to a holding folder; emptying it is your action.
- **Fast first, detailed later:** thumbnails, hashes, layout and faces come first so you can browse within minutes;
  tags, quality and descriptions fill in shoot by shoot, newest shoots first.
- **Private by design:** no cloud, no upload; location is stripped from exports by default.

### 3. Mail
Already built: tidy, spam checks, sender folders, rules. To add:
- **Triage view:** needs reply / waiting on them / FYI / clean-up.
- **Reply drafts** written in your style, sent only through Actions.
- **Follow-up tracker:** mail you sent with no answer after N days becomes a "Needs you" card.

### 4. PC monitor and reporter
- **Hardware:** CPU, RAM, GPU (Arc via Vulkan/WMI), disk space and SMART health, temperatures where Windows
  exposes them.
- **Software:**
  - installed apps, startup items, pending Windows/winget updates;
  - crashes and errors from the Event Log;
  - what is using the disk or memory.
- **Reports:** a daily or weekly report on a schedule. You can ask "what changed since last week?"
- Everything is read-only. Fixes (for example uninstalling a startup item) go through Actions.

### 5. Code
- Point it at a folder or cloned repo. It can write, document (README, comments, changelog) and review (bugs
  plus the existing security audit).
- Changes go to a branch under the existing branch rule. Pushing still asks you each time.

### 6. Create
- **Images:** keep the current generator and move it here.
- **Video:** start with a ½-day test of whether local video generation (for example Wan 2.1 1.3B) runs on the
  Arc B580 at a usable speed. If it doesn't, video stays out rather than being half-built.

### 7. Documents and analysis
- **Upload an image** for a vision model (gemma3, already used for photos), or **upload a document**
  (PDF/Word/Excel/text).
- Then ask about it, summarise it, or have it rewritten.
- Writing tools: spelling, grammar, flow and tone, with changes shown as tracked suggestions.
- **System testing:** give it a site or a flow ("sign up, then check the email arrives") and it runs the steps
  in the built-in browser and reports a pass or fail with screenshots. It runs only against sites you name.

### 8. Business data (APIs and databases stay)
- The existing data connectors stay (read-only) and become the Business desk's sources for invoices,
  customers, the helpdesk and your applications.
- The connectors also feed the Ask engine. You can ask "how are invoices doing?", "which customers are
  overdue?", "how is the helpdesk this week?" or "trend of tickets per application".
  - Answers come from real queries and show the numbers, the query and a chart.
  - Nothing is estimated.
- **Saved views:** an invoice summary, overdue customers, helpdesk open and closed per application, and
  resolution time. Each is a "Needs you" card when something crosses a limit you set.
- **Trends:** week-on-week or month-on-month per customer or application, with a short written analysis.
- Phase 0 only checks that the connectors still work: they are not hidden.

### 9. Actions: one approval queue
- Every outward step lands here first, with exactly what will be sent and where, and waits for Approve, Edit
  or Reject. That covers mail, website forms and WhatsApp.
- **WhatsApp:** replies are drafted locally and sent through WhatsApp Web in the built-in browser. You sign in
  yourself, and each message is approved. There is no official local WhatsApp API; the Business Cloud API would
  be a cloud, opt-in option only.
- Money and passwords stay with you, as now.

### 10. Every part is a module you can switch on and off
Each desk and each shared ability (Photos, faces, Mail, PC monitor, Code, Create, Documents, Business, Actions,
Voice, Browser, Learning, Scheduled tasks, Web pages, and every new one added later) becomes a **module** with the
same parts, so it is either fully there or fully off:
- **A switch.** Off means really off: not in the menu, not in the Ask box's tools, no background work, nothing
  loaded into memory, no models kept loaded. Its data stays on disk and is there again when switched back on.
- **"Only while in use"** as a third setting where it fits (for example Voice, faces, Browser): loaded when you open
  it or the Ask box needs it, unloaded again after a few idle minutes, to keep memory free on this PC.
- **Its full set of parts, declared in one place:** menu entry, desk page, Ask-box tools, background jobs, what it
  needs downloaded (models, files), health check, settings, data folders, what Tidy up and Backup include, and its
  tests. A module is not finished until every part works on its own; adding a new one means filling in the same list.
- **Dependencies are shown:** switching off Photos asks before also switching off faces; Actions items that belong to
  a module that is off are paused, not lost.
- This replaces today's Settings → Functions switches (FUNCTION_INFO in shell.js), which hide pages but do not
  unload everything.

### 11. Admin panel
One page to run and repair the app, replacing scattered settings. It opens from Settings and from any "not working"
message.
- **Modules:** every module with its switch (on / only while in use / off), its state (ready, working, needs
  something, error), memory it uses now, and a **Check** button that runs its health check and says in plain words
  what is wrong and the one-click fix.
- **Models and downloads:** every model the app uses, in one list: Ollama models (size, loaded or not, Unload), the
  voice models (Whisper small for listening, Kokoro and its one voice for speaking), the face models (YuNet, SFace),
  and anything later. For each: downloaded or not, size on disk, where it is, **checked** (files present and their
  sizes and checksums right), **Test** (listen: transcribe a built-in sample; speak: say a sentence; faces: find the
  face in a built-in picture), **Download / Repair**, **Remove**. Nothing downloads without you pressing the button.
- **Voice, properly manageable:** the voice module shows each step on its own (microphone found and allowed, Whisper
  downloaded and passing its test, Kokoro downloaded and passing its test, GPU or CPU in use) so a broken voice says
  which step fails instead of not working.
- **Storage:** what each module keeps on disk (catalogues, caches, thumbnails, chats, images, logs, models) with
  Clear for the ones that can be rebuilt.
- **Logs and errors:** the last errors per module in plain words, with Copy for a bug report (stays on this PC).
- **Maintenance:** Backup, Tidy up connections, restart a module, reset a module's settings, rebuild a catalogue's
  index, check the whole app (runs every module's health check).

**Done in 3.14:** voice checked end to end in the packaged app (it works on a clean profile); the Admin voice test now shows which step fails on your PC. Original note: voice did not work on the installed app. Diagnose it from the installed 3.13.0
(models present? Whisper and Kokoro load? GPU path vs CPU path? microphone permission?), fix it, and build the voice
module's checks so the Admin panel shows exactly which step failed.

## Order and estimated time
Estimates are working days of build plus automated testing at the pace of recent releases, plus your testing
on your PC.

| Phase | Work | Estimate | Release |
|---|---|---|---|
| 0 | Remove and hide the items above, consolidate docs, full regression | 1–2 days | 3.12 (**done**) |
| 1 | New shell: Ask box Home, 8-desk menu, "Needs you" cards | 2–3 days | 3.13 (**done**; voice simplified, app slimmed) |
| 1b | Voice fix; module system (switch, only-while-in-use, full parts list) moved onto every existing part; Admin panel (modules, models and downloads with check/test/repair, storage, logs, maintenance) | 4–5 days | 3.14 (**done**) |
| 2 | Ask engine: shared index, embeddings, per-desk query tools, cited answers | 3–4 days | 4.0-beta1 (**done**) |
| 3 | Photos (**3.15: shoots, quality, picks, posting sets, captions, export, reports, sidecars, move rules done**; faces, viewer and person/rating filters done in 3.16): unsorted-folder pass and sort (1–2 days), shoot layout and faces that learn (3–4 days), quality, picks and close duplicates (2 days), descriptions in context (1 day), move by tag rules with preview and undo (1–2 days), browser and viewer (2 days), XMP sidecars (1 day), shoot reports with posting set, crops, export presets and caption drafts (3 days), library reports (1 day) | 15–18 days | 4.0-beta2 |
| 4 | Mail: triage, reply drafts, follow-up tracker | 3–4 days | 4.0-beta2 (**done**) |
| 5 | PC monitor and reporter | 2–3 days | 4.0 (**done**) |
| 6 | Actions queue, including WhatsApp Web | 3–4 days | 4.0 (**done**) |
| 7 | Documents and analysis, writing checks, site/system testing | 3 days | 4.0 (**done**) |
| 7b | Business desk: saved views, trends, Ask over APIs and databases | 3–4 days | 4.0 (**done**) |
| 8 | Code desk (mostly regrouping what exists, plus document/review flows) | 2–3 days | 4.0 (**done**) |
| 9 | Create: images moved in, plus the video test (and build, if feasible) | 1–4 days | 4.0 (images **done**; video test waits for your OK to download) |
| 10 | Hardening, performance at scale, docs, final packaged test | 2–3 days | **4.0** (**done**) |
| | **Total** | **≈ 44–60 working days (about 9–12 weeks)** | |

Each beta is a working installer you can use. Order is by what you use most: Photos and Mail before Code and
Create.

## Risks
- **Faces:** accuracy on side-on or poorly lit shots, heavy makeup or masks, and twins or lookalikes. Mitigation:
  the folder names give each person a large, sure starting set; you confirm uncertain matches. Nothing is moved
  without the preview → approve step.
- **Time for the vision pass** on a large archive (about a day for 25,000 photos). Mitigation: background, resumable,
  shoot by shoot; the file pass and faces do not wait for it.
- **Video on Arc:** may not be practical locally. This is decided by the ½-day test, not assumed.
- **WhatsApp Web:** may break when WhatsApp changes its page, or flag automated use. Mitigation: one approved
  message at a time, never bulk sending.
- **Model quality:** small local models can misuse tools. Mitigation: per-desk tools with narrow inputs, and the
  real-model tests kept for every desk.

## Rules that stay unchanged
- Local first, no telemetry.
- Models are never auto-downloaded.
- Every outward action needs approval.
- Money and passwords stay with you.
- All testing happens on test profiles and copies of your files.
- The GitHub branch rule stays.

## Ready to resume (state at 4.0.0)
- **All phases built** (0 to 10). 4.0.0: PC report, Actions queue with WhatsApp Web, Documents (Word/Excel/PowerPoint,
  tracked suggestions, site tests), Business views, Code → Work on code, Ask tested at 45 000 items.
- **Video (phase 9):** not started. The ½-day test needs a local video model (for example Wan 2.1 1.3B, several GB)
  and a runtime that uses the Arc B580; that download waits for the owner's go-ahead. Until then video stays out.
- **Waiting on the owner:** WhatsApp Web with your own sign-in; Triage and the PC report on your own PC and mailbox;
  Business views on your real data; People on real faces; Admin → Voice → Test on your PC.
