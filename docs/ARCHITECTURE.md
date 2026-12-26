# Architecture

Overwatch is an Electron app with **no build step**: plain JavaScript in the renderer, CommonJS modules in the main process, and Node's built-in SQLite (`node:sqlite`) for every local catalogue. Local AI runs in [Ollama](https://ollama.com); speech, faces and image-making run in-process or as local helper programs.

## The processes

```
┌──────────────────────────── main process (electron/main.cjs) ────────────────────────────┐
│  IPC handlers (every request checked: must come from the app's own page)                 │
│  ├─ privacy.cjs   the one way out to the network + privacy log                           │
│  ├─ guard.cjs     outside text → information, never instructions; secrets masked          │
│  ├─ modules.cjs   every part (always on): health checks, storage, error list              │
│  ├─ desks: ask · mail-triage · photos · faces · pc-report · code-desk · business · …      │
│  └─ models.cjs    Ollama registry, Auto model choice, load/unload, resource monitor       │
└──────────────▲───────────────────────────────────────────────────────────▲───────────────┘
               │ contextBridge (electron/preload.cjs: window.ollamaDesktop) │ HTTP
┌──────────────┴──────────── renderer (index.html + *.js) ───┐       ┌──────┴──────┐
│  sandboxed, contextIsolation, no Node; one page per desk   │       │   Ollama    │
│  <webview> tabs for the built-in browser (own profile)     │       │ (this PC or │
└────────────────────────────────────────────────────────────┘       │  your LAN)  │
  workers: voice/stt-worker.js, voice/tts-worker.js,                  └─────────────┘
  faces/face-worker.js, electron/photo-*-worker.cjs
```

- **Main process** (`electron/main.cjs`, the large file) wires everything: windows, IPC handlers, Ollama calls, files, scheduled tasks. The feature logic lives in the modules beside it.
- **Preload** (`electron/preload.cjs`) exposes one object, `window.ollamaDesktop`, with a named function per IPC channel. The renderer never gets Node.
- **Renderer** is plain scripts loaded by `index.html` that share one global scope (hence `npm run check`, which catches duplicate top-level names). `shell.js` draws the menu and pages; each desk has its own script.
- **Workers** keep heavy work off the UI: speech recognition and the voice (transformers.js / Kokoro on ONNX in the renderer), face detection (OpenCV models in a worker), and near-duplicate search and clean-up plans for very large photo libraries (Node worker threads).

## Source layout

| Path | What is there |
| --- | --- |
| `index.html`, `*.js`, `*.css` (root) | The renderer: one script per desk or page (`photos.js`, `email.js`, `system.js`, `admin.js`, …). |
| `electron/` | The main process: `main.cjs`, `preload.cjs`, and one module per feature (table below). |
| `voice/` | Speech-recognition and voice workers, and the microphone worklet. |
| `faces/` | Face detection and recognition (worker and shared core). |
| `assets/`, `build/` | Logo (SVG source), app icon, installer icon. |
| `scripts/` | Icon generation, and the install kit for another PC. |
| `tools/` | Developer tools: the name check and the engine test runner. |
| `tests/` | Engine tests (`tests/engine`), interface tests over DevTools (`tests/ui`), stand-ins (mock Ollama, IMAP test server), regression scripts (`tests/run`). |
| `docs/` | User guide, building, this file, the 4.0 plan. |

Every page, chat tool, background job and IPC group is listed in [FUNCTIONS.md](FUNCTIONS.md) (written by `npm run inventory`). IPC handlers live in each module's `registerIpc(ipcMain, deps)`; those not yet moved are still in `main.cjs`.

### Main-process modules

| Module | Role |
| --- | --- |
| `privacy.cjs` | **The only way out to the network.** The privacy log (every connection and outside action), two fixed host rules (GitHub calls only to github.com and api.github.com, the vulnerability lookup only to api.osv.dev), `guardedFetch`, Chromium hardening (no autofill, spellcheck or media-router calls), and blocking every non-file request from the app window. Since 4.1 beta 5 there are no privacy modes and no per-capability switches. |
| `guard.cjs` | Prompt-injection and secret scanning of outside text (mail, documents, web pages, databases); closed credential files. |
| `core-principles.cjs` | The fixed base of how the assistant behaves (approval before acting, no claims without sources). |
| `sheriff.cjs` | One decision per message: what kind of help it needs, which model, which tools. |
| `models.cjs`, `gpu.cjs`, `gpu-split.cjs`, `hardware.cjs` | Ollama model registry, Auto model choice, keep-alive and unloading, GPU/RAM split, resource monitor. |
| `modules.cjs` | Every part declared once with a health check, storage and error list (the Admin desk). Every part is always on. |
| `action-queue.cjs`, `actions.cjs` | Everything outward (send an email, a WhatsApp message, open an app) goes into one approval queue. `actions.cjs` lists the outside actions, each "asks each time" or "logged"; there are no switches. |
| `ask.cjs`, `ask-sources.cjs`, `search.cjs`, `context.cjs`, `memory.cjs`, `learning.cjs` | The Ask index across desks, document search (SQLite FTS5 + meaning), context layers, memory as Markdown, lessons. |
| `email.cjs`, `mail-triage.cjs`, `mail-checks.cjs`, `mail-writer.cjs`, `roles.cjs` | IMAP/SMTP with your own server, triage from headers, phishing checks, the writer that keeps your voice. |
| `mail-extras.cjs` | 4.1: calendar files (.ics), attachments saved safely (bills and receipts by themselves, a folder per month), snippets. |
| `wa-brain.cjs` | 4.1: the WhatsApp chat list read in WhatsApp Web (chats not opened); each new message read once into `wa-brain.db`; WhatsApp in Today and the morning brief read the store. |
| `doc-brain.cjs` | 4.1: invoices, statements and contracts from chosen folders and mail attachments, read once into `doc-brain.db`; money and dates checked against the text; Documents → Read for you, the brief and Ask read the store. |
| `morning-brief.cjs` | 4.1: Your day on Home, composed from the stores (no model), and its daily notification. |
| `mail-brain.cjs` | 4.1: each new email read once by the model (summary, reply needed, to-dos, payments, dates, quick replies) into `mail-brain.db`; Mail → Today, Home and Ask read the store. |
| `photos.cjs`, `photo-pro.cjs`, `photo-near*.cjs`, `photo-plan-worker.cjs`, `raw.cjs`, `faces.cjs` | Photo catalogue, the Gallery listing and your own tags, shoots and rules, near copies, RAW previews, faces. |
| `pc-report.cjs`, `posture.cjs`, `sysinfo.cjs` | The PC report (read-only), privacy posture check, drives. |
| `code-desk.cjs`, `github.cjs`, `audit.cjs` | Code tasks, GitHub with the branch rule, security audits of your own repositories. |
| `data.cjs`, `business.cjs`, `doc-text.cjs`, `pdf.cjs`, `writing-check.cjs` | Data sources and SQL, business views, Office/PDF text, writing checks. |
| `browser.cjs`, `site-test.cjs`, `web.cjs` | The built-in browser (own profile), site tests, reading public pages. |
| `follow-up.cjs` | Follow up on Home: one list across mail, WhatsApp, Instagram, Facebook and Actions, read from their stores. |
| `meta.cjs` | Instagram and Facebook through Meta's API: accounts (token in `safeStorage`), reading, the store, sending after approval. Guide: `docs/META-SETUP.md`. |
| `images.cjs`, `voice.cjs` | Local image-making (stable-diffusion.cpp), voice preferences and models. |
| `backup.cjs` | One-file backup and restore of the profile. |

## Data

Everything is in the profile folder (`%APPDATA%\ollama-chat-desktop`, or `OLLAMA_CHAT_DATA_DIR`):

| Store | What |
| --- | --- |
| JSON files | Chats, settings, connections. Secrets (mail passwords, tokens) are encrypted with Windows DPAPI through Electron `safeStorage`. |
| `ask.db`, `knowledge.db`, `context.db`, `sheriff.db`, `mail-brain.db`, `wa-brain.db`, `doc-brain.db` | The Ask index, document search, context layers, routing history, what the mail, WhatsApp and documents brains found (SQLite). |
| `catalog.db` per photo library | Tags, people, quality, shoots. |
| `memory/` | What the assistant remembers, as Markdown you can edit. |
| Model folders | Voice, face and image models, each downloaded only when you press a button. |

**The model works once per item.** A desk asks the model about each item a single time, stores the result in SQLite, unloads the model, and every report, filter and Ask answer reads SQLite afterwards. That keeps the graphics card free and makes reports instant and repeatable.

## Safety layers

1. **Network:** the app window cannot fetch anything off the PC; main-process traffic goes through `privacy.guardedFetch`, which applies the two fixed host rules and logs every connection.
2. **Outside text:** content from mail, files, web pages and databases is wrapped as data, scanned for injection and secrets, and never treated as an instruction.
3. **Actions:** anything that leaves the PC or changes something outside the app waits in the approval queue for **Approve**, per action. Money and passwords stay with the user.
4. **IPC:** every handler checks that the request came from the app's own page; browser tabs have no bridge.
5. **Windows:** `contextIsolation`, `sandbox`, no `nodeIntegration`; helper windows (reports, PDF output) are sandboxed too, and those that only print a page run with JavaScript off.
6. **Git:** the GitHub desk works on `ollama-chat/…` branches only, never force-pushes, merges or deletes, and asks before each push or pull request.

## Testing

- `tests/engine`: module tests in Node or Electron, with stand-ins (mock Ollama, a local IMAP/SMTP server, generated photos and RAW files). `npm test` runs them all.
- `tests/ui`: interface tests that drive the real app over the Chrome DevTools protocol on a test profile, against the mock Ollama or real models.
- `tests/run/*.ps1`: the full regression, the packaged-app suites, and helpers.

Details: [tests/README.md](../tests/README.md).
