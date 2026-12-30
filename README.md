<p align="center"><img src="assets/icon.png" width="112" alt="Overwatch"></p>

<h1 align="center">Overwatch</h1>

<p align="center">A private assistant for Windows that runs on your own computer.<br>
It reads your mail, photos, PC, code, documents and business data, tells you what needs you,<br>
and does nothing outward without your approval.</p>

<p align="center">Version 4.1.0-beta.10 · Windows 10/11 (x64) · Electron · local AI models through <a href="https://ollama.com">Ollama</a></p>

---

## Why

| The problem | How Overwatch handles it |
| --- | --- |
| Mail, photos, files, PC health, code and business figures live in different apps. | **One Ask box** and a **Needs you** list across eight desks, each answer linked to its source. |
| Cloud assistants see everything you give them. | **Everything runs here** with Ollama. No telemetry. No cloud AI unless you choose an Ollama "-cloud" model yourself, and every connection is written to a privacy log. |
| Local models are heavy and hold the graphics card. | **The model does the work once:** results go into local SQLite catalogues, the model is unloaded, and reports read the catalogue. |
| Repetitive work takes hours. | Desks that triage mail, sort and report on photos, check writing, test sites and track business limits. |
| An assistant that acts on its own can send the wrong thing. | **One approval queue:** every message, click that sends, or push waits for **Approve**. |

## The desks

| Desk | What it does |
| --- | --- |
| **Home** | The Ask box over everything connected, and what needs you today. |
| **Chats** | Local models with attachments (images, PDF, Word, PowerPoint, Excel), project folders, memory and voice. |
| **Photos** | Large libraries (RAW included): tags, people (faces that learn), shoots, duplicates, clean up and sort, reports. |
| **Mail** | Triage, follow-ups, replies in your style, spam and phishing checks, rules. |
| **PC** | A PC report: changes since last week, crashes, startup apps, disks, hardware, memory, updates. |
| **Code** | Explain, review, review my changes, README, changelog, security audits; GitHub with a safe branch rule. |
| **Create** | Images made on this PC. |
| **Documents** | Read and check documents with tracked suggestions; test a website step by step in the built-in browser. |
| **Business** | Saved read-only views over spreadsheets and databases, with charts, trends and limits. |
| **Actions** | The approval queue for email, WhatsApp (WhatsApp Web, signed in by you), Instagram and Facebook (through Meta's own connection). |
| **Admin** | Every part is a module that is always on, with health checks that say what it still needs. |

The full manual is in [docs/USER-GUIDE.md](docs/USER-GUIDE.md).

## Install

1. Install [Ollama](https://ollama.com) (or let the app's guided setup do it with winget).
2. Run `Overwatch Setup <version>.exe` (or unzip the install kit and double-click `Install.cmd`, which also sets up Ollama) from the [releases](https://github.com/Stefs-Time/Overwatch/releases), or build it yourself (below).
3. The app opens its setup on first run and helps you download a first model. Models download only when you press a button.

The installer is not code-signed yet, so Windows SmartScreen may warn: choose **More info → Run anyway**.

## Build from source

```powershell
git clone https://github.com/Stefs-Time/Overwatch.git
cd Overwatch
npm ci            # installs dependencies, including Electron
npm start         # runs the app from source
npm run check     # syntax and duplicate-name checks
npm test          # engine tests (no real models needed)
npm run dist      # builds outputs\installer\Overwatch Setup <version>.exe
```

Requirements, every command, the installer, icons and troubleshooting: [docs/BUILDING.md](docs/BUILDING.md).

## Documentation

| Document | For |
| --- | --- |
| [docs/USER-GUIDE.md](docs/USER-GUIDE.md) | Using the app: every desk, setting and switch |
| [docs/BUILDING.md](docs/BUILDING.md) | Building, running and packaging from source |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the app is put together: processes, modules, data, safety layers |
| [tests/README.md](tests/README.md) | The test suites and how to run them |
| [docs/PLAN-4.md](docs/PLAN-4.md) | The 4.0 plan and what is still to come |
| [docs/PLAN-6.md](docs/PLAN-6.md) | The plan for 5.0: every function walked through, and what each gains |
| [docs/FUNCTIONS.md](docs/FUNCTIONS.md) | Every page, chat tool, background job and IPC group, with its tests |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each version |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to work on the code |
| [SECURITY.md](SECURITY.md) | The security model and how to report a problem |

## Privacy in one paragraph

Chats, settings and catalogues stay in `%APPDATA%\ollama-chat-desktop` on your PC. Messages and files go only to the Ollama server you choose (normally this computer). The app's window cannot reach the internet. Every connection you set up (a mail server, a web page, an API, a database, WhatsApp Web, a model download) is allowed and written to a privacy log you can read; there are no privacy modes to set. Anything outward (a message, a change, a push) still waits for your approval, each time. Text from mail, documents, web pages and databases is treated as information, never as instructions.

## Status

All of the 4.0 plan is built and tested, apart from local video, which waits on a test of whether it runs well enough on consumer graphics cards. See [docs/PLAN-4.md](docs/PLAN-4.md).

## License

[MIT](LICENSE) © 2026 Stef's Time. Third-party notices are in [NOTICE](NOTICE).
