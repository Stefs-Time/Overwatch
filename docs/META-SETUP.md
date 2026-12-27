# Instagram and Facebook: setting them up

Overwatch reads your Instagram messages and your Facebook Page's messages through **Meta's own connection** (its
official API), shows who is waiting for your answer in **Mail → Today** and **Home → Follow up**, and sends a reply
only after you approve it in **Actions**. It never asks for your Instagram or Facebook password and never reads
their web pages.

This guide is for the owner. The same steps, shorter, are in the app: **Instagram & Facebook** in the menu, then
**Connect Instagram…** or **Connect a Facebook Page…**.

> **Read this first.** The connection was built from Meta's developer documentation as it stood on
> 26 December 2026 (Graph API v27.0) and tested against a stand-in for Meta's service. It has **not** been run with a
> real account yet: your first connection is that test. Meta also renames its menus now and then; where a name
> below is not what you see, look for the nearest match. If a step fails, the error Overwatch shows and the
> "If something goes wrong" table below say what to do.

## What works with what

| You have | Works? | How |
|---|---|---|
| Instagram **professional** account (Creator or Business) | Yes | Part 1 |
| Instagram **personal** account | After switching it to Creator (free, about a minute, can be switched back) | Part 1, step 1 |
| Facebook **Page** | Yes | Part 2 |
| Facebook **personal profile** (your own Messenger inbox) | **No.** Meta gives no program access to it | Use a Page for the business |

Meta's limits, which no program can change:

- **You can only reply.** A message can go only to someone who wrote to you first.
- **24 hours.** A reply through the connection must be sent within 24 hours of the person's last message. After
  that Overwatch still shows the message, says so, and you answer in the Instagram or Facebook app.
- **One text message, up to 1,000 characters.** Pictures and voice notes are shown as "a picture, voice message or
  reaction"; open the app to see them.
- **Reading does not mark anything as read** at Meta. A message counts as read there once a reply is sent.

## Part 1: Instagram (about 15 minutes)

1. **Make the account professional.** On your phone, in Instagram: *Settings → Account type and tools → Switch to
   professional account*. Choose **Creator** or **Business**. The account must be **public**.
2. **Make a developer account.** On a computer, open `developers.facebook.com`, sign in with your Facebook login,
   and press **Get started**. Accept Meta's Platform Terms (this is your agreement with Meta; read it).
3. **Create an app.** *My Apps → Create app*. Choose the use case that mentions **Instagram** and messaging; app
   type **Business**; any name (for example "Overwatch"). The app is only for you: it stays in development mode
   and needs no review, because it serves only your own account (Meta calls this *Standard Access*).
4. **Add your Instagram account to the app.** In the app, open *Instagram → API setup with Instagram business
   login*. Under "Generate access tokens" press **Add account**, sign in to Instagram and allow what it asks. Two
   permissions matter: `instagram_business_basic` and `instagram_business_manage_messages`.
5. **Generate the token.** Press **Generate token** next to the account, sign in once more, and copy the token.
   Treat it like a password: do not email it, paste it in a chat, or save it in a document.
6. **Allow message access.** On your phone, in Instagram: *Settings → Messages and story replies → Message controls
   → Connected tools → Allow access to messages*. (Meta documents this switch for its other login type; it is
   listed here because turning it on does no harm and its absence produces a clear error.)
7. **Connect in Overwatch.** *Instagram & Facebook → Connect Instagram…*, paste the token, **Check and connect**.
   Overwatch asks Meta which account the token belongs to and shows its name. Then press **Read now**.

**The token lasts 60 days.** While you keep using Overwatch it renews the token by itself about once a week. If
Overwatch stays closed for more than 60 days the token ends: repeat step 5 and connect again.

## Part 2: A Facebook Page (about 15 minutes)

1. **You need a Page** and must be an admin of it (or have the *Messaging* task on it).
2. **Use the same developer account and app** as for Instagram, or create them as in Part 1, steps 2 and 3.
3. **Add Messenger to the app.** In the app dashboard, add the **Messenger** product and open *Messenger → Messenger
   API settings*.
4. **Add your Page.** Under "Access tokens" press **Add or remove Pages**, choose the Page and allow what it asks.
   The permissions that matter: `pages_messaging`, `pages_read_engagement`, `pages_manage_metadata`
   (and `pages_show_list` to find the Page).
5. **Generate the token.** Press **Generate token** next to the Page and copy it. It must be the **Page** token.
   Your own user token is refused by Overwatch ("Use the Page access token").
6. **Connect in Overwatch.** *Instagram & Facebook → Connect a Facebook Page…*, paste the token, **Check and
   connect**. Leave *Page ID* empty unless Overwatch asks for it.

**How long the Page token lasts** depends on how it was made; a token from the dashboard may be short-lived
(Meta does not say how long on the pages read for this guide). For one that does not expire, Meta's page "Get long-lived tokens" describes exchanging your user token
for a long-lived one and then asking for the Page token again; Page tokens made that way have no end date. If
Overwatch says the token is no longer accepted, make a new one and connect again.

### Real customers (Advanced Access)

Meta's documentation says two things that do not agree. Its Messenger overview says App Review is "not required if
you only send and receive messages for your own Facebook Page". Its error reference has an error for messaging
"users who are not admins, developers or testers of the app until pages_messaging permission is reviewed and the
app is live". So with a new app you may at first see only conversations with people who have a role on the app or
the Page.

**Test it early:** connect the Page, ask someone with no role to message it, press **Read now**. If their message
shows, nothing more is needed. If Overwatch reports that the app needs Advanced Access, then in the app dashboard:
*App Review → Permissions and Features → pages_messaging → Request Advanced Access*, complete **Business
Verification** if asked, describe the use truthfully (you answer your own customers' messages from a desktop
program, with a person approving every reply), and switch the app to **Live**. Meta decides; it can take days or
weeks. These steps are yours: Overwatch does not submit anything to Meta.

The same may apply to Instagram, although Meta's Instagram overview says Standard Access is "all your app needs"
for your own account.

## Using it

- **Mail → Today → Instagram and Facebook:** each person waiting for your answer, most urgent first: who, a one-line
  summary, their message, and up to three ready replies. **Reply…** opens your reply to check; it then waits in
  **Actions**. **Done** puts a conversation away until they write again.
- **Home → Follow up:** the same people, in one list with your email and WhatsApp, marked with the account.
- **Actions:** **Approve and send** sends that one reply. **Reject** drops it, and the conversation asks for you
  again. Nothing is sent without your approval.
- **Check:** every 30 minutes while Overwatch is open, or 15, 60, or only when you press **Read now**.
- **Urgent messages** give a Windows notification.

## What Overwatch stores, and how to remove it

- **The access token:** encrypted by Windows (the same protection as your mail passwords), in `meta.json` in the
  app's profile. Never shown again, never given to a model, never in the privacy log, never in a web address.
- **What was read:** per conversation, the newest message, who sent it, and the model's card, in `meta-brain.db` in
  the profile. The message is read by your local model only.
- **Disconnect…** (Mail → Today, beside the account) removes the token and everything read from that account from
  this computer. The token itself stays valid at Meta until it ends: to end it now, delete the app in the Meta
  dashboard, or remove the app's access in Instagram's settings (look for *Apps and websites*) or in the Page's
  settings (look for *Business integrations*).
- **The privacy log** records each connection, read, renewal and send, with counts, not message text.

## If something goes wrong

| Overwatch says | Meaning | What to do |
|---|---|---|
| "That does not look like an access token" | Something other than the token was pasted | Copy the whole token again, with nothing before or after |
| "…no longer accepts the access token" | The token ended or was withdrawn | Generate a new one (Part 1 step 5 or Part 2 step 5) and connect again |
| "…did not say which account it is for" | The token is of the wrong kind | Instagram: make it under *API setup with Instagram business login*. Facebook: use the Page token |
| "Message access is switched off for this Instagram account" | The Instagram setting in Part 1 step 6 | Turn on *Allow access to messages* |
| "…can only talk to people who have a role on the app or the Page" | The app needs Advanced Access | See "Real customers" above |
| "Meta only lets you reply within 24 hours…" | The reply window closed | Answer in the Instagram or Facebook app, then press Done |
| "Meta says there were too many requests" | Meta's rate limit | Nothing; Overwatch tries again at the next check |
| "…the access token does not have the permission this needs" | A permission was not allowed when adding the account | Add the account or Page to the app again and allow everything it asks |
| "Could not reach Instagram / Facebook" | No internet, or Meta is down | Try again later |
| Nothing shows after **Read now** | No conversation has a newest message from the other person, or the account has only message *requests* older than 30 days | Send the account a message from another account and read again |

## For developers

- `electron/meta.cjs`: accounts, the API client, the store and sending. `electron/follow-up.cjs` takes its rows;
  `electron/action-queue.cjs` holds its replies (`instagram`, `facebook`); `social-today.js` is the window.
- Requests go through `privacy.check(…, 'meta')`, which allows only `graph.instagram.com` and `graph.facebook.com`.
- Tests: `tests/engine/meta.cjs` and `tests/ui/social.mjs`, against `tests/meta-test-server.cjs` (port 11640 in the
  UI suite). A test profile can point the client at the stand-in (`meta:test-base`); other profiles refuse.
- Not confirmed against Meta's live service: the exact response shapes of each request, whether the app must be in
  Live mode for an owner's own account, and the cursor format for paging (Overwatch reads the first 25
  conversations and does not page). Reading is by polling; Meta recommends webhooks, which need a public server and
  so do not fit a desktop program.
- **Personal accounts through the built-in browser are not built.** Automated reading of a personal inbox is likely
  against Meta's terms and puts the account at risk; it is the owner's decision and has not been made.
