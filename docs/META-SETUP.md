# Instagram and Facebook: what is prepared, and what the owner has to do

Status: **prepared, not connected.** Overwatch does not read Instagram or Facebook yet. This page says what is in
the code, the two ways to connect, and the steps only the owner can take. The facts about Meta's rules were read
from Meta's developer documentation on 26 December 2026; check them again before starting, because they change.

## What is in the code

- **Follow up (Home)** already takes Instagram and Facebook rows. `electron/follow-up.cjs` lists both channels, and
  `compose()` accepts ready-made rows in `src.social`:
  `{ channel: 'instagram' | 'facebook', id, who, text, since, priority, account, accountType: 'personal' | 'business', kind }`.
  Each row shows its account and whether that account is personal or business, so both kinds sit in one list.
  `tests/engine/follow-up.cjs` covers this.
- **Nothing sends these rows yet.** The reader (the part that talks to Meta or reads the inbox) is not written.

## The two ways to connect

| | Business use: Meta's official API | Personal use: the built-in browser |
|---|---|---|
| Works with | Instagram professional accounts (Business or Creator); Facebook **Pages** | Personal Instagram and Facebook profiles |
| Needs from Meta | A developer app. For your own accounts Meta's Standard Access applies, which needs no App Review | Nothing |
| Can break | Rarely; the API is versioned | Whenever Meta changes its pages |
| Meta's terms | Allowed | Automated reading of a personal inbox is likely against them; the account carries the risk |
| Replies | Instagram: only to someone who wrote first, within 24 hours | Typed into the page after your approval, as WhatsApp is today |

Meta's messaging API has no way to read a personal Facebook profile's Messenger inbox: it covers Pages. An
Instagram personal account can be switched to a professional (Creator) account for free, and with "Instagram API
with Instagram Login" it does not need a linked Facebook Page.

## Steps only the owner can take (business use)

Overwatch never creates accounts, accepts terms or submits anything to Meta for you.

1. **Instagram:** in the Instagram app, switch the account to a professional account (Creator or Business).
2. **Facebook:** have a Facebook Page for the business. A personal profile cannot be connected through the API.
3. **Create a Meta developer account** at developers.facebook.com and accept Meta's Platform Terms.
4. **Create an app** there. Add the Instagram product (API setup with Instagram Login) and, for the Page, the
   Messenger product.
5. **Add your own accounts** to the app: the Instagram professional account and the Page. With only your own
   accounts the app can stay at Standard Access; App Review and Business Verification are needed only to serve
   accounts you do not own.
6. **Generate the access tokens** in the app dashboard for the Instagram account and the Page (the Page token needs
   the messaging permissions: `pages_messaging`, `pages_read_engagement`, `pages_manage_metadata`).
7. **Give Overwatch the tokens** in its own settings screen once the reader exists. They will be stored encrypted
   by Windows (`safeStorage`), never in a file in plain text and never in this repository.

## What is still to build

1. The reader for the official API (`electron/meta.cjs`): conversations for the Instagram account and the Page,
   through `privacy.guardedFetch`, each new message read once by the local model and kept in SQLite, like the mail
   and WhatsApp brains. Tests against a local stand-in for Meta's API; never a real account.
2. Replies through Actions, with your approval each time, inside Meta's 24-hour window.
3. The browser reader for personal accounts, only if the owner accepts the risk above. It has not been run on any
   real account.
