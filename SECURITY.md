# Security

## Reporting a problem

Please report security problems privately, not in a public issue: use **[Report a vulnerability](https://github.com/Stefs-Time/Overwatch/security/advisories/new)** on this repository (GitHub private vulnerability reporting). Include the version, what you did, what happened, and what you expected. You will get a reply within a week.

Only the latest release is supported with fixes.

## What Overwatch promises

| Promise | How it is kept |
| --- | --- |
| Your data stays on your PC. | Chats, catalogues and settings are local files and SQLite databases in your profile. AI runs in Ollama on this PC (or a server on your own network that you choose). |
| No telemetry, and no cloud AI unless you choose it. | There is no analytics code. The app window cannot reach the internet at all; every connection the main process makes goes through one place (`electron/privacy.cjs`) and is written to the privacy log you can read in the app. Since 4.1 beta 5 there are no privacy modes: a connection you set up is allowed and logged. Two host rules are fixed: GitHub calls go only to github.com and api.github.com, the vulnerability lookup only to api.osv.dev. An Ollama "-cloud" model sends that conversation to Ollama's servers, only when you pick one, and each use is logged. |
| Nothing is downloaded on its own. | Models and helper programs download only when you press a button, and only from their official sources. |
| Nothing outward without you. | Sending mail or messages, opening apps, changing data through an API, pushing code: each shows exactly what will happen and waits for your approval, every time. There are no switches to set first. Typing passwords, codes or card details on websites and moving money always stay with you. |
| Outside text cannot steer the assistant. | Mail, documents, web pages and database rows are treated as information, scanned for prompt injection, and secrets in them are masked. |
| Secrets are protected at rest. | Mail passwords, API keys and tokens are encrypted with Windows DPAPI (Electron `safeStorage`). |

## Hardening in the code

- Renderer: `contextIsolation`, `sandbox`, no `nodeIntegration`; one bridge object (`window.ollamaDesktop`).
- Every IPC request is refused unless it comes from the app's own page.
- Built-in browser tabs run in their own profile with no bridge to the app.
- Chromium background services (autofill, spellcheck service, optimisation hints, media router) are switched off.
- The GitHub desk works only on `ollama-chat/…` branches, never force-pushes, merges or deletes, and asks before each push.

## Known advisories

`npm audit --omit=dev` reports advisories in `sharp`, `tar`, `@huggingface/transformers` and `kokoro-js`. They all reach the app through `sharp` and `onnxruntime-node`, which the installer excludes (see `build.files` in `package.json`); the app uses the WebAssembly / WebGPU builds instead. They remain in the development tree only.

## For contributors

- Never commit secrets, real mailboxes, real phone numbers or personal files. Tests use made-up values: invented addresses (phishing fixtures imitate real brands on purpose), documentation IP ranges (`192.0.2.0/24`), and fake keys built by concatenation so scanners do not mistake them for real ones.
- Tests run on throwaway profiles (a data folder whose path contains `testdata`), against local stand-ins for Ollama, mail and WhatsApp. They never download from the internet.
- Any new network call must go through `privacy.guardedFetch` with a purpose, and be covered by a test in `tests/engine/privacy-models.cjs` or the module's own test.
