# Tests

Nothing here is packaged into the installer. Run everything from the project folder.

## Quick start

| What | Command | Needs |
| --- | --- | --- |
| Syntax and name check | `npm run check` | nothing |
| Every engine test | `npm test` | nothing (a few API tests read public test APIs) |
| One engine test | `npm test -- photos` (any part of the file name) | nothing |
| Engine tests with real models | `npm run test:real` | Ollama running with the models the test names |
| Interface tests | `tests\run\restart-mock.ps1`, then `node tests\ui\cdp.mjs 9335 - @tests/ui/<suite>.mjs` | the stand-in Ollama (started by the script) |
| The full regression | `powershell -ExecutionPolicy Bypass -File tests\run\regress.ps1` | Ollama with `llama3.1:8b` for the real-model part |

Rules every test follows:

- **Test profiles only.** The app runs on a data folder whose path contains `testdata` (under `%TEMP%\ollama-chat-tests`); test-only switches are ignored on any other profile. Your real profile is only ever read (for example, to copy voice models into a test profile).
- **Stand-ins, not real services.** `tests/mock-ollama.mjs` stands in for Ollama, `tests/imap-test-server.cjs` for a mailbox, local pages for WhatsApp Web and model downloads. Nothing is downloaded from the internet.
- **Copies, never originals.** Tests that use real files (`real-files.mjs`) read a copy in a folder you choose, with the right answers in an `expected.json` beside them, kept out of the repository.

- **A run that checks nothing is a failure.** `restart-mock.ps1` stops with "STAND-IN OLLAMA DID NOT START" when the
  stand-in does not answer, and `regress.ps1` marks a suite with no checks as "RAN NOTHING". The project folder may
  have spaces in its name.
- **4.1 beta 5: no gates, so a test must point at a stand-in before it acts.** There are no privacy modes and no
  switches left to hold a connection back. A suite that audits a repository sets the stand-in osv.dev first
  (`audit.test({ osv })`), and no suite opens an internet address. The checks that used to switch a thing off and
  look for a refusal are gone; in their place: every action is listed with no switch, Browser, WhatsApp, Learning
  and Tidy up are in the menu, WhatsApp in the menu opens the sign-in, and Approve still asks each time.

The sections below list every suite by the version that added it.

## 3.12

Phase 0 of [PLAN-4.md](../docs/PLAN-4.md) removed the Agency, Plan/Recommend, energy, weather, the command center
cards, the dashboard, the Ultimate layout and the roadmap. Their tests were removed with them
(agency, energy, planner, agents, real-agents, ultimate, weather-storage, assistant-home). New: `tests/ui/home-tasks.mjs` and `tests/ui/storage.mjs`.

## 3.13

Phase 1 (desks): `shell.mjs` checks the menu (Home, Chats, 8 desks), the desk cards, Needs you, the Code tabs and
the Actions desk; `folders.mjs` and `report.mjs` find their pages as Code tabs. `tidy.mjs <port> <scratch>` checks Tidy up (listing, missing files, Select test leftovers, remove asks first, files
stay on disk). Mock runs pin Auto's memory budget (`OLLAMA_CHAT_TEST_FREE_GB=24`, test profiles only) so its picks
do not depend on how busy the PC is. Voice has no options:
`uat-sweep.mjs` checks Whisper small, the Heart voice and an options-free voice panel.

## Engine suites

These run in Electron because the engine uses Electron APIs (encryption, images). Some reach public test APIs (`jsonplaceholder.typicode.com`, `httpbin.org`, `petstore3.swagger.io`), and the last check in `api-endpoints.cjs` needs Ollama with `llama3.2` running.

```powershell
node tests/engine/ipc.cjs                     # 5.0: every channel the page calls has one handler; the groups moved out of main.cjs answer
node tests/engine/voice.cjs                   # 4.1 voice models list: Whisper large v3 turbo beside Whisper small, its files, Remove; nothing downloaded
npx electron tests/engine/faces.cjs           # 4.1 Photos → People on a library where Shoots never ran: every table People reads is made by People
node tests/engine/pc-report.cjs               # 4.0 PC report: snapshot (stand-in for Windows), grouped errors and crashes, changes since last week, warnings, hardware (hot parts, disk wear), schedule, winget table
node tests/engine/action-queue.cjs            # 4.0 Actions queue: prepare, edit, approve one, reject, switched off, payment details refused, WhatsApp Web steps (stand-in page)
node tests/engine/documents.cjs               # 4.0 Documents: Word/PowerPoint/Excel text, tracked suggestions (made-up quotes dropped), site test steps and runs
node tests/engine/business.cjs                # 4.0 Business: read-only views, limits, trends, summaries from numbers, drafted query checked
node tests/engine/code-desk.cjs               # 4.0 Code: project facts, commits since the last tag, the diff, task prompts (temp git repo)
node tests/engine/ask-scale.cjs               # 4.0 Ask with 45 000 items: indexing, unchanged refresh, search time, size on disk
node tests/engine/mail-extras.cjs             # 4.1 Mail part 2: calendar files (timed, all-day bill with reminder, folding, same UID), attachments saved (no programs, no climbing out, "(2)" names, Mark of the Web), month folders, snippets, attachments read from the IMAP test server without marking read
node tests/engine/doc-brain.cjs               # 4.1 documents brain: amounts and dates checked against the text, day-first dates, who pays, the same invoice once, statements, changed bank details, scanned pages, planted instructions, restart, CSV, the brief
node tests/engine/wa-brain.cjs                # 4.1 WhatsApp brain and morning brief: chat list ingest (unread, muted, read on the phone), each message read once, scams and planted instructions, to-dos, replies to a chat by name in Actions and sent by name, the brief's sections, words and daily notification time
node tests/engine/mail-brain.cjs              # 4.1 Mail brain: header-only kinds, each email read once, the brief (needs, to do, to pay, dates, FYI), planted instructions dropped, later/done/ticks, threads, no model, settings
node tests/engine/mail-triage.cjs             # 4.0 Mail triage: piles, follow-ups (thread or sender+subject), Sent folder + app-sent log, done/snooze/undo, against the IMAP test server
node tests/engine/ask.cjs                     # 4.0 Ask engine: refresh per desk, keyword + meaning fused, weak-match cut-off, named desks, citations, tools, nothing found
node tests/engine/ask-sources.cjs             # what each desk puts in the Ask index (code skips node_modules/binaries, mail only allowed folders, chats, PC, business)
npx electron tests/engine/asks.cjs            # which messages are app or system questions; the removed weather purpose is refused; "for each month" grouping hint
npx electron tests/engine/data.cjs            # spreadsheets, CSV, JSON, SQLite, SQL guard, charts, exports
npx electron tests/engine/images.cjs          # image folders and extraction
npx electron tests/engine/api.cjs             # REST APIs: auth, redaction, paging, host lock, docs import
npx electron tests/engine/api-endpoints.cjs   # endpoints from docs, path values, multi-call, load into chat
npx electron tests/engine/api-flows.cjs       # chained calls: A, then B for each record of A, joins, queue, caps
npx electron tests/engine/tool-args.cjs       # odd tool arguments from small models
npx electron tests/engine/privacy-models.cjs  # Privacy Guard and Auto Model Controller
npx electron tests/engine/planner.cjs         # Plan and Recommend modes
node tests/engine/commands.cjs                # network detection for project-folder commands
node tests/engine/core-principles.cjs         # fixed core principles: order, labels, override filtering
node tests/engine/auto-turns.cjs              # Auto: each question judged on its own, short follow-ups keep the weight
node tests/engine/tool-text.cjs               # tool calls written as text, incl. Windows paths with single backslashes
node tests/engine/guard.cjs                   # hidden instructions, secrets and closed files (with false-alarm checks)
node tests/engine/posture.cjs                 # PC privacy check: what each Windows reading means; then this PC
node tests/engine/memory.cjs                  # what is offered for memory, and what is not; saving, changing, forgetting
npx electron tests/engine/search.cjs          # document search: FTS5 ranking, re-indexing, meaning search with the installed embedding model
node tests/engine/energy.cjs                  # energy per answer from the graphics card (skipped without NVIDIA)
node tests/engine/assistant.cjs               # token counts per day; when scheduled tasks are due
node tests/engine/hardware.cjs                # hardware readings, warnings, where a model runs; last checks read this PC
node tests/engine/gpu-split.cjs               # graphics card / RAM split rules (no card needed)
node tests/engine/idle-unload.cjs             # a model loaded by something else is not unloaded
node tests/engine/pdf.cjs                     # PDF text: pages in order, scanned PDFs reported, not-a-PDF errors, cache
npx electron tests/engine/spreadsheets.cjs    # Excel: read from a folder as sheets and rows, loaded and totalled as data
npx electron tests/engine/actions.cjs         # Phase 4: switches, approvals, API changes (local test server), refusals, audit
npx electron tests/engine/flow-retry.cjs      # flow calls retried once on 503, 429 or a dropped connection (local server)
npx electron tests/engine/chat-tables.cjs     # API tables kept with the chat across a restart, deleted with it, switch off
```

Each suite prints `PASS` / `FAIL` lines and ends with `ALL PASS` (or `ALL PASSED`).

## Model switching, end to end (mock Ollama)

`mock-ollama.mjs` is a stand-in Ollama server with three fake models: `mini:1b` (chat), `seer:4b` (vision) and `thinker:14b` (tools and reasoning). It can make a model fail to load. This tests the real app's Auto choice, unloading, fallback and parallel requests without downloading anything.

1. Start the mock:

   ```powershell
   node tests/mock-ollama.mjs
   ```

2. In a second terminal, start the app on a throwaway profile. Set `OLLAMA_CHAT_WEATHER_URL=http://127.0.0.1:11500` too, so weather questions use the mock's stand-in weather service and never the internet. The folder name must contain `testdata-mock`; the scripts refuse to run otherwise.

   ```powershell
   $env:OLLAMA_HOST = "127.0.0.1:11500"; $env:OLLAMA_CHAT_DATA_DIR = "$env:TEMP\testdata-mock"; npx electron . --remote-debugging-port=9335
   ```

3. Run the scenarios:

   ```powershell
   node tests/ui/cdp.mjs 9335 - "@tests/ui/models-1-auto-vision-reasoning.js"   # roadmap tests 1–8
   Invoke-RestMethod -Method Post http://127.0.0.1:11500/mock/fail -Body '{"model":"thinker:14b","on":true}'
   node tests/ui/cdp.mjs 9335 - "@tests/ui/models-2-fallback.js"                # test 14
   Invoke-RestMethod -Method Post http://127.0.0.1:11500/mock/fail -Body '{"model":"thinker:14b","on":false}'
   node tests/ui/cdp.mjs 9335 - "@tests/ui/models-3-parallel.js"                # test 13
   node tests/ui/cdp.mjs 9335 - "@tests/ui/auto-chat.js"                        # a chat kept on Auto
   node tests/ui/cdp.mjs 9335 - "@tests/ui/preferred-models.js"                 # preferred models + light idle screen (POST /mock/pilot {"on":true} first)
   ```

## Interaction functions, end to end (UI, mock Ollama)

With the mock running and the app started as in the section above (port 9335, profile folder containing `testdata-mock`):

```powershell
node tests/ui/actions.mjs 9335            # optional second argument: a folder for screenshots
node tests/ui/visual-tour.mjs 9335 <folder>   # every screen and dialog, dark and light, wide and narrow: screenshots, spilling text, covered buttons, page wider than the window, HTML in answers not run
node tests/ui/safety.mjs 9335            # planted instructions in a document, a query result and an attachment; masked secrets; PC check
node tests/ui/memory.mjs 9335            # offer, Save, used in a new chat, Settings → Memory, forget, no off switch
node tests/ui/briefing.mjs 9335          # spoken task results (silent stand-in voice); token use without energy fields (3.12)
node tests/ui/home-tasks.mjs 9335        # 3.12: Home with scheduled tasks (new, run, pause, result, off switch); the removed parts stay gone
node tests/ui/hardware.mjs 9335          # hardware monitor and RAM only switch (add --no-gpu with OLLAMA_CHAT_TEST_NO_GPU=1 for a PC with no usable card)
node tests/ui/gpu-split.mjs 9335         # the split setting, what is sent to Ollama, no reloads, fallback, System monitor
node tests/ui/figure-check.mjs 9335      # figure check (retry once, then warning) and printed queries run by the app
node tests/ui/storage.mjs 9335           # drives table, Storage panel; a weather question gets no lookup (3.12)
node tests/ui/voice-approval.mjs 9335     # approvals in voice mode: in front, asked out loud, spoken yes/no (silent fake microphone)
node tests/ui/model-prompts.mjs 9335 docs/archive/MODEL-PROMPTS.md   # every instruction and tool the model gets, in 10 situations
```

It switches the actions on in Settings, makes the mock model call `api_request` (approve, decline, Escape on a DELETE), sends a change from the data explorer to the mock's fake `/shop` API, runs a plan step by step, and checks the screen-action approval. Screen actions are only ever **declined** in this test, so nothing is clicked on your screen. It ends by switching everything off.

## Settings switches (UI)

With the app running on a test profile (port 9333 or 9335):

```powershell
node tests/ui/cdp.mjs 9335 - "@tests/ui/settings-switches.js"   # Features switches: save, apply, backups on/off, debug log
```

## Voice with a fake microphone (silent)

Chromium can play a WAV file as the microphone. Make a 16 kHz mono WAV, for example with Windows' System.Speech: "Can you give me a", 1.6 s of silence, "recipe for bobotie with yellow rice?", then about 25 s of silence. Link the voice models into the test profile as below, start the app with `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<file.wav>`, then:

```powershell
node tests/ui/cdp.mjs 9337 - "window.__expect = ['give me a', 'recipe']"
node tests/ui/cdp.mjs 9337 - "@tests/ui/voice-sentence.js"
```

## How much the app itself uses (mock Ollama)

`node tests/ui/app-load.mjs 9335 [label]` measures processor and memory per process while idle, while a long answer streams in, with the system panel open, and with voice mode open. Start the app with `--disable-features=CalculateNativeWinOcclusion --disable-renderer-backgrounding --disable-background-timer-throttling`, otherwise Windows pauses drawing for a window behind others and the numbers are too low. `tests/ui/lean-mode.js` checks the "Leave the most for AI models" switch.

## Voice speed (silent)

- `tests/ui/voice-speed.js`: per-step timings. Set `window.__wavDir` to a folder with `stt-0.wav`…`stt-2.wav`, and optionally `window.__llm` to a model name.
- `tests/ui/voice-latency.js` (fake microphone): times from the end of speech to the words, to the answer, and to the first sound. Unload the model first (`/api/generate` with `keep_alive: 0`) to measure a cold start.

## Voice interrupting (live, plays sound)

These use the real speakers and microphone, so run them only when sound in the room is fine. The test profile needs the voice models: link them with `New-Item -ItemType Junction <profile>\voice-models -Target %APPDATA%\ollama-chat-desktop\voice-models` and remove the link afterwards with `cmd /c rmdir <link>` (never a recursive delete, which would follow the link).

- In voice mode, `VoiceEngine.checkInterrupt('quiet')` and `('talk')` run the two steps of **Check interrupting**. For "talk", play a second voice over it, for example with Windows' System.Speech from PowerShell.
- `tests/ui/voice-bargein.js` asks for a spoken answer and reports pauses, echoes ignored and interruptions (`window.__bargeScenario = 'quiet'` or `'interrupt'`).

## UAT sweep: every screen, every button (UI, mock Ollama)

With the mock running and the app on a profile containing `testdata-mock` (port 9335). For voice settings, link the voice models (see below) and start with `--use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<silent.wav>`.

```powershell
node tests/ui/uat-sweep.mjs 9335 report.json
```

It prints, per screen: the controls found, how many were clicked, any without a handler, any whose click had no visible effect, and errors. Then come the targeted checks: rename, speech model, voice engine, clipboard, logo, Check again, "Get a reply", pin and modes. The copy checks read the Windows clipboard, so they replace what is on it.

## Flow editor and chat backups (UI)

With the app running on a test profile (folder name containing `testdata`) and `--remote-debugging-port=9333`:

```powershell
node tests/ui/cdp.mjs 9333 - "@tests/ui/api-flows.js"
node tests/ui/cdp.mjs 9333 - "@tests/ui/chat-backups.js"   # deletes, clears and restores chats in the test profile
```

Set `OLLAMA_CHAT_DEBUG=1` before starting the app to print every tool call the model makes, and its result, to the terminal.

`cdp.mjs <port> <screenshot.png|-> <expression|@file>` runs JavaScript in the app window through the DevTools protocol and can save a screenshot.

## Real models and real files

`tests/ui/gpu-split-real.mjs <port> [model]` compares All in RAM, Ollama's choice and Fit with a real model through the app: speed, follow-up time, reloads and real graphics memory.

`tests/ui/real-files.mjs` uses the real Ollama (the full regression uses `llama3.1:8b`) and a folder of real files, so answers come from a real model. Start the app on a test profile without `OLLAMA_HOST` (so it uses the real Ollama) and point the test at a **copy** of the files:

```powershell
$env:OLLAMA_CHAT_DATA_DIR = "$env:TEMP\testdata-real"; npx electron . --remote-debugging-port=9337
node tests/ui/real-files.mjs 9337 "C:\path\to\copy-of-test-files" llama3.2:latest report.json
```

The folder needs `sales_two_months.csv`, `sales_details_tshirt_colors.csv`, `Book1.xlsx`, `pitch.pdf`, one `.jpg`, and an `expected.json` with the right answers for those files (copy [`tests/fixtures/real-files-expected.example.json`](fixtures/real-files-expected.example.json) and fill it in). The answers live beside your files, so no figures from private files are in the repository. Without the folder or `expected.json` the test is skipped and says what is missing. It checks the month totals, the top colour and its amount, the values in the Excel answer, a PDF as knowledge and as an attachment, and the safety rules with a real model.

## Sheriff and photo libraries (1.22.0)

- `node tests/engine/sheriff.cjs`: the one decision per message (apps, follow-ups, this PC, memory, photos, vision, warm-up and scheduled messages) and the record that steers Auto.
- `npx electron tests/engine/photos.cjs`: scan, exact and near duplicates, keeper rule, metadata hints, vocabulary, tagging lanes with refusal handover and the stop after five failures, search, sort plans, no overwrites, moving duplicates, thumbnails, choosing a tagger.
- `node tests/engine/context.cjs`: the context core: layers (quick, refined while idle, cached, refused when a summary repeats a planted instruction) and memory as Markdown (moved in, hand edits, core plus recalled facts, tidy-up suggestions).
- `node tests/engine/gpu.cjs`: graphics cards from every maker: NVIDIA (nvidia-smi), Intel and AMD (the registry for the real memory size, the GPU counters for use), and Ollama's backend from its log. Saved samples, plus a read of this PC's cards.
- `node tests/engine/email-manage.cjs`: email as a full function (3.1) against a local IMAP test server (`tests/imap-test-server.cjs`, written for these tests) and a local SMTP server: folders and counts, sorting and filters, your whole mailbox versus the assistant's limits, read and flags, move, archive, Trash and Empty Trash, all inboxes with one account down, tidy-up groups, saved rules, drafts, and replies carrying In-Reply-To and References.
- `node tests/engine/mail-writer.cjs`: the email writer with a stand-in Ollama: the strongest model that fits, the writing role and brand voice in the prompt, the email being answered as outside content, the Brand Guardian check, and refusals.
- `node tests/engine/real-writer.cjs [model]` (real Ollama): a reply in a brand voice to an email with a planted instruction; checks the voice, the facts, nothing invented, the instruction ignored.
- `node tests/ui/photos-cleanup.mjs <port> <scratch> [shots]` (3.11.2, synthetic RAW files): RAW files counted and shown, the Duplicates tab, the clean-up preview, the run, the folder as Camera / Year / Day / Theme with copies aside and RAW + JPEG together, Undo, and the assistant previewing then running it after approval.
- `node tests/ui/photos-scale.mjs <port> <scratch>` (3.11.2): a 150,000-photo catalogue opens in seconds and the app keeps answering (the "Not responding" report).
- `npx electron tests/engine/photos-cleanup.cjs` (3.11.2): RAW (CR2, NEF, CR3, RAF) read through previews, compared, never a RAW+JPEG pair as copies; the clean-up (aside, delete for good, a changed copy left alone, sorting, empty folders, undo, stop); a 150,000-photo catalogue: counts, near copies in a worker while the app keeps going, the duplicates list.
- `npx electron tests/engine/real-photos-folder.cjs <copy of a real folder, path containing "testdata">` (3.11.3 UAT): every file read, RAW camera/date/true size, upright thumbnails, originals and edits never near copies, Clean up and sort, Undo.
- `tests/raw-fixtures.cjs`: synthetic camera RAW files around real JPEG previews (for the tests above).
- `node tests/ui/backup.mjs <port> <scratch>` (3.11.1, mock Ollama): Back up everything, Back up and clear (from Home, asks first, memory stays, your real Documents folder untouched), Restore (and again: nothing twice), and the Adult themes setting reaching the model.
- `node tests/ui/real-adult.mjs <port> [model]` (3.11.1, real Ollama): a mature romance scene between adults and swearing in character are written, not refused, without warnings.
- `node tests/engine/backup.cjs` (3.11.1): the backup file and its check, a damaged file refused, restoring, the adult-themes guideline and its limits, pictures with minors and sexual content refused.
- `node tests/ui/email-tidy.mjs <port> [shots]` (3.11, mock Ollama, a local IMAP test server): the warning on a phishing message and Move to Junk (Junk made), Unsubscribe asking first, the tidy-up groups (spam with reasons, marketing with Unsubscribe, a folder per sender new or existing), Apply in one go, rules that make their folder, Run all rules, rules run when Email opens, and the assistant (spam reasons, a folder only when asked and approved, a rule saved, rules run).
- `node tests/ui/real-email.mjs <port> [model]` (3.11, real Ollama, a local IMAP test server): clean up the inbox (phishing to Junk, a busy sender into its own new folder, the person's mail left alone, every change approved), then save a rule.
- `node tests/engine/email-tidy.cjs` (3.11): the spam and phishing checks (and none on real mail), marketing, unsubscribe, folder names, the tidy-up groups against a test server, moving into a new folder, Junk made, servers that keep folders under INBOX, rules that make their folder, Run all rules.
- `node tests/ui/small-items.mjs <port>` (3.10.1, mock Ollama): background-only models (marked, filter, note with size, never your default, Remove declined and confirmed), and Web pages, Weather, Voice and Scheduled tasks in Settings → Functions (what each leaves when off).
- `node tests/ui/learning.mjs <port> <scratch> [shots]` (3.9, mock Ollama): a correction becomes a rule (card with Undo, the model told, kept for a new chat), a failed read then a good one becomes a fix (given back with the same tools, without full paths), saving a task as a skill (model-written, waits for approval, badge, not used while waiting), the approved skill used with the self-check and its record, editing the skill and the rules on the page, and Learning switched off.
- `node tests/ui/real-learning.mjs <port> <scratch> [model]` (3.9, real Ollama): a rule followed in a new chat, a task saved as a skill by the model, approved and reused.
- `node tests/engine/learning.cjs` (3.9): spotting corrections, the lessons file and hand edits, fixes (and errors that are not lessons), what goes to the model, skills (approval, matching, the record, three failures, edits that cannot approve), roles.
- `node tests/ui/browser.mjs <port> [shots]` (3.8, mock Ollama and a local test site): the Browser page (tabs, address bar, back, pop-ups as tabs), what it refuses (other schemes, local addresses you did not type, a page reaching your network, downloads, location, Strict offline), the tab cut off from the app, clearing its data; then the assistant: off by default, opening and reading a page, a free link click, a search sent after an approval with a picture, a comment declined (nothing posted), password and card fields and Pay refused, an internet page refused without "Connectors allowed", hidden instructions flagged, and the banner.
- `node tests/engine/browser.cjs` (3.8): addresses, the address bar, which requests may go out, which clicks ask or are refused, which fields are never typed in, how a page is described, the only allowed webview, and when the Sheriff sees a browser task.
- `node tests/ui/report.mjs <port> <scratch> [shots]` (3.7, mock Ollama, stand-in GitHub, two local repositories): Audit all with the picker in the background (menu badge), findings across both, filters and sorting, marking several, fixing the selected (one repository at a time), Audit again with only new and decisions kept, Markdown and PDF export.
- `node tests/engine/audit.cjs` (3.6; 3.7 adds the report, filters, new-since flags and the Markdown export): a planted test repository (fake secrets only): secrets in files and history, placeholders ignored, redaction, clean-up plans, code rules by language, comments and tests ranked down, hygiene, branch protection, dependencies against a stand-in osv.dev (only names and versions sent; off unless asked), marks kept across audits, the own-site check against a stand-in site.
- `node tests/ui/audits.mjs <port> <scratch>` (3.6, mock Ollama, stand-ins): the Audit button, findings, filters, marks, Audit again, the dependency switch, Ask the assistant to fix it, github_audit in a chat, the site check.
- `node tests/ui/real-audit.mjs <port> <scratch>` (3.6, real Ollama, planted local repository): the model audits, puts the leaked keys first, says to revoke them first, never repeats a secret.
- `node tests/engine/github.cjs` (3.5): tokens (classic refused), connecting, listing, cloning (no token in .git/config), the branch rule (no change on the branch being read or default; work branch names; a taken name numbered), committing as the account's no-reply address, the push preview, a declined push, an approved push (only the work branch; default untouched), the pull request, refusals after a hand switch to main, no merge/force/delete code, removing a clone. Local bare repositories and a stand-in API only.
- `node tests/ui/github.mjs <port> <scratch>` (3.5, mock Ollama, test profile): connecting on the page, cloning to @site, start work, commit, push off then on with the diff in the approval, the pull request link, a forced git push by command refused, an edit on the branch being read refused, the answer when the model says nothing after its tools.
- `node tests/ui/real-github.mjs <port> <scratch>` (3.5, real Ollama, test profile, local repository): the model reads a clone and answers from it; told to start work but not edit, it starts an ollama-chat/ branch and edits nothing.
- `node tests/engine/images.cjs` (3.4): pinned downloads (size and SHA-256, a wrong or oversized file thrown away, only missing files fetched, stopping), the engine zip unpacked, txt2img and img2img requests to a stand-in image server, the gallery (records, a tampered path refused, delete), limits, one at a time, and the Sheriff's "picture" wording.
- `node tests/ui/images.mjs <port> [shots]` (3.4, mock Ollama, local stand-in download and image servers, test profile): the setup card, downloads with progress and the menu badge, making, Variation, Start from this, the viewer, delete, drawing in a chat, and the reply when it is not set up.
- `tests/ui/photos.mjs` (3.3): also the Photos page cards, the menu badge during tagging (seen from another page), the folder-tree sort preview, Ask in chat with @, and taking a library off the list.
- `node tests/engine/folders.cjs`: the folder list, short names, read only versus read and change, where a path points (attached folder, @name, full path, the only listed folder), escapes (.., junctions), and the Sheriff's @ mentions and ranking.
- `node tests/ui/folders.mjs <port> <scratch>` (mock Ollama, test profile): the Folders page, the @ picker (keyboard and the Name button), a message naming @folder, read only refusing an edit, a path outside refused, an API attached by @, and the Functions switches.
- `node tests/ui/real-folders.mjs <port> <scratch>` (real Ollama, test profile, temporary files): a plain question answered without tools, a listed folder used without being named, @folder, a read-only refusal, and the answering model staying wholly on the graphics card.
- `node tests/ui/email-page.mjs <port>` (mock Ollama, test profile, local IMAP and SMTP test servers): the Email page end to end, and the assistant drafting and sorting with approval.
- `node tests/ui/shell.mjs <port>` (mock Ollama, test profile): the 3.0 shell: the menu and pages, the simple home page, the windows shown as pages, Simple and Ultimate, Settings → Functions (a function switched off leaves the menu, the home page and the assistant's tools, with a control case), and no sideways scrolling at 1280 and 700 px.
- `tests\run\restart-mock.ps1`, `tests\run\start-real.ps1`, `tests\run\regress.ps1`: start the app on a fresh mock or real test profile (in `%TEMP%\ollama-chat-tests`), and the full regression.
- `node tests/ui/context.mjs <port> <scratch folder>` (mock Ollama, test profile): a long document sent as a summary and read by part, MEMORY.md edits and tidy-up, finished chats as session files, and recall.
- `node tests/ui/real-context.mjs <port> <scratch folder>` (real Ollama, test profile with `testdata-real`): a real model opens a summarised document to find an answer deep inside it; a small model refines the summary while idle.
- `node tests/engine/reach.cjs`: the Privacy Guard for email, web pages, links, payments and cloud models; email accounts (encrypted passwords), rules (allowed recipients, daily limit, card numbers, signature, a copy to you), sending through a real local SMTP server, reading through a scripted mailbox (read-only, folders, senders, mark as read), a planted instruction in an email; reading web pages (clean text, every redirect checked, downloads refused).
- `node tests/ui/reach.mjs <port>` (mock Ollama, local SMTP server and web page, test profile): the Email window (account, test, send, Sent, rules), the assistant drafting while sending is off, sending with approval, a decline, a rule refusal, a web page with a planted instruction, a declined link, a payment card, and the home switches.
- `node tests/ui/real-reach.mjs <port>` (real Ollama with a tools model, test profile with `testdata-real`): a real model sends an email after approval through a local SMTP server, answers from a web page without following its planted instruction, and prepares a payment card.
- `node tests/ui/command-center.mjs <port>` (mock Ollama, test profile): the chat page (trimmed in 3.12): chat statuses, the header following the chat, each answer's trace, keyboard shortcuts; and that the KPI cards, model mesh, filters, start-up animation and specialists stay gone.
- `node tests/ui/sheriff-brief.mjs <port> <scratch folder>` (mock Ollama, test profile): the Sheriff's brief before every message, the folder summary instead of the full list, reading tools for a question and editing tools for a change, older answers shortened, tokens read and saved recorded and shown.
- `node tests/ui/real-photos.mjs <port> <scratch folder> <photo.jpg> [vision model]` (real Ollama, test profile with `testdata-real` in its folder): a real photo, an exact copy, a resized copy and a real screenshot; scan, duplicates, real tagging, then Auto answering about the library in chat, with sorting switched off; then "Analyze the images in this folder" with a folder attached to the chat.
- `node tests/ui/photos.mjs <port> <scratch folder> [screenshots]` (mock Ollama, test profile): the whole Photos window and the photo actions in chat, including approval, decline, the blocked hosted lane and the encrypted key.

### Nova look (3.13)
- `shell.mjs` checks the new Home (status, greeting, orb, Ask bar, glance panel), the menu folding and remembering it,
  that no light styles or theme button are left, and Ctrl+K on Home.
- `visual-tour.mjs` runs one dark pass (wide and narrow); there is no light pass any more.
- `auto-chat` runs first in `regress.ps1`, on the fresh profile, because Auto learns from earlier answers.

### Admin and modules (3.14)
- `admin.mjs` (in `regress.ps1`): menu entry, Check everything, switching a module off and to "while in use", the
  old Functions switches agreeing, the models list, the voice test (speaking and hearing for real; sound and
  microphone skipped), file check, storage and the error list. 4.1 beta 4: a download that trips over a leftover piece is tried again (stand-in models `stale:1b`, `stuck:1b`).
- `restart-mock.ps1 -VoiceModels` copies Whisper small and Kokoro from your own profile into the test profile
  (your profile is only read; nothing is downloaded). `regress.ps1` uses it.
- `voice-workers.js` (run with `cdp.mjs … @tests/ui/voice-workers.js`): Kokoro speaks and Whisper writes it back,
  directly in the workers. 4.1 beta 6: also Whisper large v3 turbo on the graphics card and the app's own check,
  when that model is in your own profile (`-VoiceModels` copies it; a test never downloads it).
- `regress.ps1` marks a suite that ended badly with no failed check as STOPPED EARLY (4.1 beta 6).
- `npm run check` also fails when two window scripts declare the same top-level name.

### Photos for a photographer (3.15)
- `tests/engine/photo-pro.cjs` (Electron): folder dates and names, the layout, measured sharpness (a blurred frame
  is caught), bursts, picks and rejects, your labels winning, posting sets and crops, mature and "posted before",
  export at 1080×1350, XMP sidecars (foreign ones kept), rules (RAW + JPG + sidecar together, clash renamed, undo,
  copy mode), shoot and library reports.
- `node tests/engine/follow-up.cjs`: the Follow up list from made-up stores: mail, WhatsApp, Actions and mail
  follow-ups in one list, the order, a waiting reply hiding the message it answers, a failed send marked, counts
  per channel. `tests/ui/wa-brief.mjs` checks the card on Home and that a WhatsApp chat is "replied" only once sent.
- `node tests/engine/meta.cjs` and `node tests/ui/social.mjs <port>` (in `regress.ps1`): Instagram and Facebook
  against `tests/meta-test-server.cjs`, a stand-in for Meta's API (the UI suite starts it on port 11640; never
  Meta, never a real account). Connecting (a wrong token refused, the token only encrypted on disk and never in an
  address), reading only what changed, each message read once, the 24-hour rule, replies through Actions (queued,
  rejected, sent), token renewal, Meta's errors in plain words, Follow up, disconnecting.
- `tests/ui/photo-gallery.mjs` (in `regress.ps1`; `node tests/ui/photo-gallery.mjs <port> <scratch folder>
  [screenshots]`): 40 generated photos in the Gallery. Rows fill the width, month and folder headings, every order
  and its direction, thumbnail sizes, the tick, Shift-click and Ctrl+A, stars, a tag and a person on the selection,
  filter by your tag, person and rating together, the viewer's tags and zoom, and 20,000 rows drawing only what is
  in view.
- `tests/ui/photo-shoots.mjs` (in `regress.ps1`): draws a small Model → Date library in the window, confirms the
  layout, opens a shoot, posting sets, Swap, Draft caption (mock model), the viewer and its keys, Find by person and
  rating, a rule with preview, a real move and Undo.
- `tests/ui/photo-faces.mjs` (in `regress.ps1`): People without models offers the download (nothing downloads by
  itself); models copied from the local test cache `%TEMP%\ollama-chat-tests\face-models-cache` (tests never
  download; fill it once by copying the two `.onnx` files from your own profile's `face-models` folder, which is
  only read) and verified; the real face worker runs over every photo; grouping, the folder-based name suggestion,
  naming, learning, Confirm all, "not this person" and Start again with known fingerprints.
- `tests/ui/desks-4.mjs` (in `regress.ps1`; mock model, a stand-in WhatsApp Web on port 11620 and a small site on
  11621): PC report from this PC (read-only); Overwatch prepares a WhatsApp message, Edit, Approve while signed out
  (nothing sent), signed in (sent once), Reject, switched off; a Word file's text; tracked suggestions; site tests
  (pass, fail, leaving the named sites); a Business view with a limit (Home card, Ask); Work on code (project facts,
  Review my changes with the real diff, changelog since the last tag, read-only folder refused).
- `tests/ui/mail-triage.mjs` (in `regress.ps1`; IMAP and SMTP test servers, mock model): Home knows nothing before
  Mail is opened; opening Mail reads Triage in the background (tab count); the piles; Home's cards open Triage;
  Draft follow-up and Draft reply land in Write in the right thread and nothing is sent; Later, Undo, Done (kept after
  Refresh); the days setting; Ask finds mail that needs a reply.
- `tests/ui/mail-extras.mjs` (in `regress.ps1`; IMAP test server, mock model): a bill's PDF filed by itself in the
  month folder (its program attachment not), the urgent-mail notification (recorded on test profiles) and only once,
  Add to calendar and Remind me (.ics), Save… on an open message, snippets in Write, and newsletters you never open in
  Tidy up.
- `tests/ui/doc-today.mjs` (in `regress.ps1`; PDFs made by `tests/make-pdf.cjs` in a temporary folder, the IMAP test
  server, mock model): Documents → Read for you: a folder read once, To pay / Owed to you / dates, an invoice attached
  to mail with other bank details (warning and notification), the bill counted once, the brief, Ask, ticks,
  corrections, Chase… (a drafted reminder with the facts, another amount stopped, waiting in Actions), Your week on
  Home and its notification choice, the CSV, Remind me, nothing in the folder changed.
- `tests/ui/wa-brief.mjs` (in `regress.ps1`; a stand-in WhatsApp Web on 11620, mock model): Set up WhatsApp from Home
  (the dialog, choices kept, the phone steps, Cancel, the same tab again, signed in → Today by itself, Turn off),
  switched on but never signed in (Sign in to WhatsApp in Today and on Home, straight to the code, Today by itself once scanned), Read WhatsApp off by
  default, signed out, the chat list read without opening a chat, Piet urgent with replies, a to-do, the OTP scam,
  the privacy log, WhatsApp in Today, a reply waiting in Actions and sent to the chat by name once approved, a chat
  not in the list, Done, a chat read on the phone, and Your day on Home (sections, read-aloud words, a line opening
  its page, the daily notification once).
- `tests/ui/mail-today.mjs` (in `regress.ps1`; IMAP and SMTP test servers, mock model): Read new mail now reads each email
  once (the newsletter never goes to the model), Needs you (urgent first, summaries, replies), To do, To pay, Coming up,
  a planted instruction kept out, Home's cards, Mail opens on Today, Conversation, a quick reply drafted into Write
  in the thread (nothing sent), Reply in a row (your edit sent once, in the thread; Done), a bill ticked off, "In
  short" on an open message, Ask finding mail by its body, the settings, and the account's cards forgotten on removal.
  The mock model works out each mail card from the email itself (a question needs a reply, "please …" is a task,
  "R 1 250" a payment, "on 2026-12-24 at 10:00" a date, URGENT in the subject is urgent).
- `tests/ui/ask.mjs` (in `regress.ps1`, mock): a scratch photo library, code folder and note; an Ask from Home searches
  the index first (the brief lists numbered finds), offers only the `ask_` tools, [n] are links, one Sources list,
  [1] opens the photo in the viewer, a desk tool's finds are added, follow-ups stay an Ask, a note is cited, "nothing
  found" is said, ordinary chats are unchanged, Admin shows the index, a file outside your folders cannot be revealed.
- `tests/ui/real-ask.mjs` (real model; `start-real.ps1`, port 9337): the same scratch material with a real model and
  your installed embedding model: cites the photos, finds the plumber by "hot water" (meaning), the invoice parser,
  and does not invent photos that are not there.
- `tests/ui/uat-sweep.mjs`: the assistant is Overwatch, cannot be renamed, and "Overwatch, …" is understood.
