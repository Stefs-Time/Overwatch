# Building Overwatch from source

## Requirements

| Need | Version | Notes |
| --- | --- | --- |
| Windows | 10 or 11, x64 | The app and installer target Windows. Most engine tests also run elsewhere, but the PC, GPU and installer parts are Windows-only. |
| Node.js | 20 or newer (built and tested on 24 LTS) | `winget install OpenJS.NodeJS.LTS` |
| Git | any recent | `winget install Git.Git` |
| Ollama | current | Only needed to *use* the app or to run the real-model tests. `winget install Ollama.Ollama` |
| PowerShell | 5.1 (built in) | For the regression scripts in `tests/run` and the install kit. |

No Python, Visual Studio or native compiler is needed: every native module ships prebuilt for Windows x64.

## Get the code and install

```powershell
git clone https://github.com/Stefs-Time/Overwatch.git
cd Overwatch
npm ci
```

`npm ci` installs the exact versions in `package-lock.json`, including Electron (downloaded once into `%LOCALAPPDATA%\electron\Cache`).

If PowerShell refuses `npm` because of the script policy, use `npm.cmd` instead (`npm.cmd ci`, `npm.cmd start`, …).

## Commands

| Command | What it does |
| --- | --- |
| `npm start` | Runs the app from source with your normal profile (`%APPDATA%\ollama-chat-desktop`). |
| `npm run check` | Duplicate-name check across the renderer scripts (they share one global scope) and `node --check` on every main file. Run it before every commit. |
| `npm test` | Every engine test in `tests/engine`, each in its own process. No real models and no internet needed. |
| `npm run test:real` | The same, plus the `real-*` tests that need Ollama running with real models. |
| `npm run dist` | Builds the installer: `outputs\installer\Overwatch Setup <version>.exe`. |
| `npm run dist:dir` | Builds an unpacked app in `outputs\installer\win-unpacked` (quicker; handy for testing the packaged app). |
| `npm run share` | Builds the installer and an install kit zip for another PC in `outputs\share`. |
| `npm run icons` | Regenerates `assets/icon.png`, `build/icon.png` and `build/icon.ico` from `assets/logo.svg` (and `logo-small.svg` for 32 px and smaller). |

## Running on a test profile

Never develop or test against your real profile. Point the app at a throwaway data folder whose path contains `testdata`; the app only honours its test switches on such a profile:

```powershell
$env:OLLAMA_CHAT_DATA_DIR = "$env:TEMP\ollama-chat-tests\testdata-dev"
npm start
```

| Variable | Effect |
| --- | --- |
| `OLLAMA_CHAT_DATA_DIR` | Uses this folder as the profile instead of `%APPDATA%\ollama-chat-desktop`. |
| `OLLAMA_HOST` | The Ollama server to use (default `127.0.0.1:11434`). The tests use a stand-in on `127.0.0.1:11500`. |
| `OLLAMA_CHAT_DEBUG=1` | Writes the debug log to the terminal as well. |
| `OLLAMA_CHAT_TEST_FREE_GB`, `OLLAMA_CHAT_TEST_NO_GPU` | Pretend free memory / no graphics card (test profiles only). |
| `OLLAMA_CHAT_WHATSAPP_URL`, `OLLAMA_CHAT_FACES_URL` | Local stand-ins for WhatsApp Web and the face-model download (test profiles only). |

`tests\run\restart-mock.ps1` does all of this for you: it starts the stand-in Ollama (`tests/mock-ollama.mjs`) and the app on a fresh test profile with DevTools on port 9335, ready for the interface tests. See [tests/README.md](../tests/README.md).

## The installer

`npm run dist` uses electron-builder with the `build` section of `package.json`:

- **NSIS installer** (assisted, not one-click): by default installs for the current user to `%LOCALAPPDATA%\Programs\Overwatch`; the folder can be changed. Start menu and desktop shortcuts.
- **What goes in** is an allow-list (`build.files`): the renderer files, `electron/`, `voice/`, `faces/`, `assets/`, `scripts/` and the production dependencies. Native image and ONNX packages that the app does not use at run time are excluded, which keeps the installer near 100 MB.
- **Not code-signed.** SmartScreen warns on first run (**More info → Run anyway**). To sign, set electron-builder's `CSC_LINK` / `CSC_KEY_PASSWORD` environment variables for your certificate; never commit a certificate.
- **Names kept for upgrades:** the package name `ollama-chat-desktop` and app ID `com.ollamachat.desktop` are from before the rename to Overwatch. They are kept on purpose so existing installs upgrade in place and keep their data folder (`%APPDATA%\ollama-chat-desktop`).

## Versioning and releases

1. Update `version` in `package.json` and add a section at the top of [CHANGELOG.md](../CHANGELOG.md).
2. `npm run check`, `npm test`, then the interface regression (`tests\run\regress.ps1`) on a test profile.
3. `npm run dist`, install the result on a test profile, and run the packaged suites (see tests/README).
4. Push the commit as the branch `release/<version>`. The Release workflow builds the installer and the install kit on
   a clean Windows PC, installs it from the zip, checks the installed app, and puts the files and `SHA256SUMS.txt` on a
   draft release. Read the draft, write the notes and publish it. Installers are never committed (`outputs/` is ignored).

## Troubleshooting the build

- **`Electron failed to install correctly`**: the Electron binary is missing from `node_modules\electron\dist`. On Node 24 the unzip step Electron uses (extract-zip with yauzl 2) stops after the first file without an error; `package.json` overrides yauzl to 3.x to fix this, so keep that override. Otherwise an interrupted install can also cause it: run `npm ci` again; or, offline, unzip the matching `electron-v<version>-win32-x64.zip` from `%LOCALAPPDATA%\electron\Cache` into `node_modules\electron\dist` and write `electron.exe` into `node_modules\electron\path.txt`.
- **`npm run check` reports a duplicate name**: two renderer files declare the same top-level name. Rename one; they share a global scope.
- **The installer is much bigger than 100 MB**: a new dependency pulled in native binaries. Exclude what is not used at run time in `build.files`.
- **`npm audit` warnings for sharp / tar / onnxruntime**: these come through development-time packages that the installer excludes; see [SECURITY.md](../SECURITY.md).
