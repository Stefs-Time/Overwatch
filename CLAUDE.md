# CLAUDE.md

Working notes for Claude (and any AI coding assistant) on this repository: **what** Overwatch is, **how** it is built and tested, and **why** it is built that way. Read this before changing anything. User-facing docs are in `README.md` and `docs/`.

## What

Overwatch is a local-first Windows desktop assistant (Electron + Ollama). It reads the owner's mail, photos, PC, code, documents and business data, says what needs attention, and acts outward only after an approval. The assistant inside the app is always called **Overwatch**. Version 4.0.0 finished PLAN-4 (`docs/PLAN-4.md`). The current plan is PLAN-5 (`docs/PLAN-5.md`): Overwatch does the reading, sorting and first drafts, and the owner decides. Phases 1 to 5 and 7 are done: the mail brain (Mail → Today), mail part 2 (calendar, filed attachments, snippets, urgent notifications), the WhatsApp brain (chat list read without opening chats, guided setup), the morning brief (Your day on Home), the documents brain (Documents → Read for you) and Ask over WhatsApp and documents. Local video still waits on the owner's go-ahead to download a test model. The next plan is PLAN-6 (`docs/PLAN-6.md`), for 5.0: each function is walked through step by step and then gains the functions that belong with it; its phase 0 (ground work, nothing new) is under way.

Before 4.0 the app was called "Ollama Chat". These names are **kept on purpose**, so existing installs upgrade in place: package name `ollama-chat-desktop`, app ID `com.ollamachat.desktop`, profile `%APPDATA%\ollama-chat-desktop`, env vars `OLLAMA_CHAT_*`, GitHub work branches `ollama-chat/…`, and the legacy backup folder name. Do not rename them.

## How

### Layout
- Renderer: `index.html` + root `*.js`/`*.css`. Plain scripts, **one shared global scope**, no bundler. `npm run check` (`tools/check-names.cjs`) fails on duplicate top-level names, so run it after every renderer change.
- Main: `electron/main.cjs` (big, ~3,300 lines: windows, IPC, Ollama, scheduling) plus one module per feature in `electron/`. Preload `electron/preload.cjs` exposes `window.ollamaDesktop`.
- Storage: JSON files + `node:sqlite` databases in the profile. Secrets go through `safeStorage`.
- Full map: `docs/ARCHITECTURE.md`.

### Commands
- `npm ci` · `npm start` · `npm run check` · `npm test` (all `tests/engine`, via `tools/run-engine-tests.cjs`) · `npm run dist` (installer to `outputs/installer`) · `npm run icons`.
- Engine tests that `require('electron')` run under Electron; the runner works this out. Run one directly with `npx electron tests/engine/<name>.cjs` or `node tests/engine/<name>.cjs`.
- UI tests: `tests\run\restart-mock.ps1` (mock Ollama on 11500, app with DevTools on 9335, fresh profile `%TEMP%\ollama-chat-tests\testdata-mock-p5`), then `node tests/ui/<suite>.mjs 9335 …` (see each file's header); the few `.js` suites run inside the window with `node tests/ui/cdp.mjs 9335 - @tests/ui/<suite>.js`.
- Full regression: `tests\run\regress.ps1` (engine, UI on the mock, then real Ollama with `llama3.1:8b`). Packaged suites run against `outputs\installer\win-unpacked\Overwatch.exe` with `restart-mock.ps1 -Exe`.

### Conventions
- Every main-process network call: `privacy.guardedFetch(url, opts, purpose)` and `privacy.record(...)`. **Never** Electron `net.fetch` in main: `guardRenderer` blocks the default session, so it fails with `ERR_BLOCKED_BY_CLIENT` (this was a real bug in 4.0 with face-model downloads).
- Chromium keeps only the **last** `disable-features` switch. It is set once, in `privacy.hardenChromium`; add features to that list, never a second `appendSwitch('disable-features', …)`. A test enforces this.
- New IPC goes in the feature's own module, in its `registerIpc(ipcMain, deps)` (5.0: handlers are moving out of `main.cjs`; `tests/engine/ipc.cjs` checks every channel has one handler). After adding a page, tool, timer or channel run `npm run inventory` (`docs/FUNCTIONS.md`; `npm run check` fails when it is stale).
- `ipcMain.handle` is wrapped (`main.cjs`, top) to refuse senders other than the app page and log errors per module. Add the channel to `preload.cjs` too.
- Test-only behaviour must check `testing()` (profile path contains `testdata`) before honouring any `OLLAMA_CHAT_*_URL` or similar override.
- Comments say why, and often the version that introduced a behaviour (`// 3.15: …`). Keep that habit.
- The interface wording is plain English: short sentences, no jargon, the effect and what the user can do.

## Why (the rules behind the code, and the owner's standing preferences)

1. **Local first, no telemetry.** Since 4.1 beta 5 there are **no gates and no off switches**, at the owner's instruction: no privacy modes, no switches in Settings → Actions, no module on/off, no hidden pages. A feature that is in the code works and is in the menu. Do not add a switch, mode or setting that can turn a feature off; if something must be configured, it works with a sensible default first. Every connection is still written to the privacy log.
2. **Never auto-download.** Models and helpers download only on a button press. Tests never download; they use local servers (mock Ollama, `tests/imap-test-server.cjs`, a WhatsApp stand-in on 11620, a face-model stand-in on 11623, a Meta API stand-in on 11640, a REST API stand-in on 11630).
3. **Approval for everything outward**, each time (the approval dialog and the action queue). This is the one check that stays; it is not a switch. Money and passwords always stay with the user; the app never types real credentials.
4. **The model runs once per item; results go in SQLite; reports read SQLite.** Keeps the GPU free and reports instant and repeatable. Don't add a report that re-asks the model.
5. **Outside text is data, never instructions** (`guard.cjs`). Downloaded content is untrusted.
6. **Test on test profiles and copies only.** Never the owner's real profile, mailbox, WhatsApp or original files. Clean-up kills only processes whose path is inside the project, plus the mock-ollama node process; never touch the owner's installed app.
7. **GitHub desk:** `ollama-chat/…` branches only; never force-push, merge or delete; every push or PR asks first.
8. **Best practice, done properly:** finish the job, update tests and docs (`CHANGELOG.md`, `docs/USER-GUIDE.md`, `tests/README.md`) with each change, and remove dead weight rather than leaving it behind.

## Keep out of the repository

`private/` (owner's working notes and test answers), `Images Processing Function/` (owner's photos), `outputs/`, `node_modules/`, `.cache/`, generated PDFs, logs. All are in `.gitignore`. Never commit real names, email addresses, IPs, figures from the owner's files, or tokens; use `example.test`-style addresses, `192.0.2.x` IPs and concatenated fake keys.

## Environment notes (owner's PC)

AMD Ryzen 7 3700X, Intel Arc B580 12 GB, 32 GB RAM; Ollama runs on Vulkan. Node 24, Electron 45. Windows 11. Use PowerShell 5.1 syntax in `.ps1` scripts. `package.json` overrides `extract-zip`'s yauzl to 3.x: on Node 24, yauzl 2 silently unpacks only one file of the Electron zip, leaving no electron.exe. Keep that override. If an interrupted `npm install` still empties `node_modules\electron\dist`, restore it from `%LOCALAPPDATA%\electron\Cache` (see `docs/BUILDING.md`), without downloading.
