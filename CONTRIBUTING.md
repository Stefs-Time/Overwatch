# Contributing

Thanks for helping. Overwatch is a privacy-first app, so a few rules are firmer than usual.

## Set up

Follow [docs/BUILDING.md](docs/BUILDING.md): `npm ci`, then `npm start` on a test profile (`OLLAMA_CHAT_DATA_DIR` pointing at a folder whose path contains `testdata`).

## Before you open a pull request

```powershell
npm run check
npm test
```

For interface changes, also run the matching suite in `tests/ui` against the mock Ollama (`tests\run\restart-mock.ps1`, then `node tests\ui\cdp.mjs 9335 - @tests/ui/<suite>.mjs`). See [tests/README.md](tests/README.md).

## Rules

1. **No new network access without the gate.** Every connection goes through `privacy.guardedFetch` with a purpose and shows up in the privacy log. The renderer never fetches off the PC.
2. **Nothing outward without approval.** Anything that sends, posts, pushes or changes something outside the app goes through the action queue.
3. **Never auto-download.** Models and helper programs download only from a button press, and tests never download.
4. **Outside text is data.** Anything read from mail, files, pages or databases goes through `guard.cjs` before it reaches a model.
5. **The model works once per item.** Store results in SQLite and let reports read SQLite, rather than asking the model again.
6. **Tests come with the change.** Engine logic gets a check in `tests/engine`; UI gets a check in `tests/ui`.
7. **No personal data in the repository.** Use made-up names, invented addresses, documentation IP ranges (`192.0.2.0/24`) and fake keys split by concatenation.
8. **Plain language in the interface.** Short sentences, no jargon, say what happens and what the user can do.

## Style

- Plain JavaScript, no build step. CommonJS (`.cjs`) in `electron/`, ES modules (`.mjs`) in UI tests.
- Renderer scripts share one global scope: give new top-level names a desk prefix and let `npm run check` catch clashes.
- Comments explain *why*, and name the version that introduced a behaviour when that helps.
- Update [CHANGELOG.md](CHANGELOG.md) and, for user-visible changes, [docs/USER-GUIDE.md](docs/USER-GUIDE.md).

## Commits and branches

Small, focused commits with a message that says what changed and why. Open a pull request against `main`.
