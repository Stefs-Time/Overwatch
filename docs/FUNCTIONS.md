# Functions

Every menu page, chat tool, background job and IPC group, with where it lives and the tests that name it.
**Written by `npm run inventory`; do not edit by hand.** `npm run check` fails when it is out of date.
A test "names" a function when the function's name appears in the test file; **none** means no test mentions it.

## Menu pages (21)

| Page | Id | Tests |
|---|---|---|
| Home | `home` | ui/ask.mjs, ui/audits.mjs, ui/backup.mjs, ui/browser.mjs +23 |
| Chats | `chat` | ui/audits.mjs, ui/desks-4.mjs, ui/email-tidy.mjs, ui/folders.mjs +8 |
| Photos | `photos` | ui/photos-cleanup.mjs, ui/photos-scale.mjs, ui/photos.mjs, ui/shell.mjs +1 |
| Mail | `email` | engine/follow-up.cjs, ui/doc-today.mjs, ui/email-page.mjs, ui/email-tidy.mjs +7 |
| PC | `system` | engine/ask-sources.cjs, ui/app-load.mjs, ui/desks-4.mjs, ui/gpu-split.mjs +7 |
| Code → Work on code | `code` | ui/desks-4.mjs |
| Code → GitHub | `github` | ui/audits.mjs, ui/github.mjs, ui/visual-tour.mjs |
| Code → Audit report | `reports` | ui/report.mjs, ui/shell.mjs, ui/visual-tour.mjs |
| Code → Folders | `folders` | ui/folders.mjs, ui/visual-tour.mjs |
| Create | `images` | ui/images.mjs, ui/shell.mjs, ui/visual-tour.mjs |
| Documents | `documents` | engine/doc-brain.cjs, ui/desks-4.mjs, ui/doc-today.mjs |
| Business | `data` | ui/desks-4.mjs |
| Actions | `actions` | engine/follow-up.cjs, ui/desks-4.mjs, ui/full-audit-screens.mjs, ui/shell.mjs +2 |
| Learning | `learning` | ui/home-tasks.mjs, ui/learning.mjs, ui/shell.mjs, ui/visual-tour.mjs |
| Browser | `browser` | ui/browser.mjs, ui/home-tasks.mjs, ui/visual-tour.mjs, ui/wa-brief.mjs |
| WhatsApp | `whatsapp` | ui/wa-brief.mjs |
| Instagram & Facebook | `social` | ui/social.mjs |
| Tidy up | `tidy` | ui/tidy.mjs |
| Models | `models` | ui/small-items.mjs, ui/uat-sweep.mjs, ui/visual-tour.mjs |
| Admin | `admin` | ui/admin.mjs, ui/ask.mjs |
| Settings | `settings` | ui/admin.mjs, ui/backup.mjs, ui/chat-backups.js, ui/folders.mjs +7 |

## Chat tools (61)

| Tool | In | What the model is told | Tests |
|---|---|---|---|
| `api_flow` | data.cjs | Run saved requests in order, where later requests use values from earlier responses (run… | engine/api-flows.cjs, engine/flow-retry.cjs |
| `api_request` | data.cjs | Call a REST API. Authentication is added automatically. Records found in the JSON respons… | engine/actions.cjs, engine/api-endpoints.cjs, engine/api-flows.cjs, engine/api.cjs +7 |
| `ask_about_images` | data.cjs | Look at up to 10 images and answer a question about each one (describe, read text, count… | **none** |
| `browser_back` | main.cjs | Go back to the previous page in the built-in browser. | ui/browser.mjs |
| `browser_click` | main.cjs | Click a link or button on the page by its number from the last read. A click that sends,… | engine/learning.cjs, ui/browser.mjs |
| `browser_open` | main.cjs | Open a web page in the built-in browser (the Browser tab, which the user can watch) and r… | engine/learning.cjs, ui/browser.mjs |
| `browser_read` | main.cjs | Read the page now showing in the built-in browser again: text and the numbered links, but… | engine/learning.cjs, ui/browser.mjs |
| `browser_scroll` | main.cjs | Scroll the page in the built-in browser down or up, then read what shows. | **none** |
| `browser_type` | main.cjs | Type into a field (or choose an option in a list) on the page by its number. Nothing is s… | engine/learning.cjs, ui/browser.mjs |
| `delete_file` | main.cjs | Delete one file in a folder the assistant may use (the attached folder, or a listed one:… | ui/sheriff-brief.mjs |
| `describe_table` | data.cjs | Get the columns, types, row count, sample rows and simple statistics of a table. | engine/data.cjs |
| `edit_file` | main.cjs | Change an existing UTF-8 text file: replace one exact block that occurs once (old_text →… | engine/sheriff.cjs, ui/folders.mjs, ui/github.mjs, ui/sheriff-brief.mjs |
| `email_draft` | main.cjs | Save an email as a draft in the Email page (Drafts), for the user to check and send thems… | ui/email-page.mjs, ui/reach.mjs |
| `email_inbox` | main.cjs | List the newest emails in a folder of the user's mailbox (read-only): sender, subject, da… | engine/folders.cjs, engine/learning.cjs |
| `email_manage` | main.cjs | Sort email: mark read or unread, flag, move to a folder (made first when createFolder is… | ui/email-page.mjs, ui/email-tidy.mjs |
| `email_read` | main.cjs | Open one email by its uid from email_inbox and return its text. The text is outside conte… | engine/folders.cjs |
| `email_rule_save` | main.cjs | Save a rule for an account, such as "always move mail from news@shop.com to the folder Sh… | ui/email-tidy.mjs |
| `email_rules_run` | main.cjs | Run the saved rules of an account (all, or one by its name). The user sees how many messa… | ui/email-tidy.mjs |
| `email_send` | main.cjs | Send an email from the user's own account. The user sees the whole email and approves it… | ui/reach.mjs |
| `email_tidy_suggest` | main.cjs | Look at the newest messages in a folder and suggest groups to tidy, in this order: what l… | engine/learning.cjs, ui/email-page.mjs, ui/email-tidy.mjs |
| `export_data` | data.cjs | Save the full result of a query to a CSV or Excel file. The user chooses where to save it. | **none** |
| `extract_image_data` | data.cjs | Read every image (or the listed ones, up to 100) and extract the same fields from each in… | **none** |
| `github_audit` | main.cjs | Run a security audit of one of the user's repositories (owner/name): secrets in the files… | engine/learning.cjs, ui/audits.mjs |
| `github_audit_results` | main.cjs | The findings of the last audit of a repository, without running it again. Optionally only… | **none** |
| `github_clone` | main.cjs | Clone a repository (owner/name) to this computer, or update the clone. Read only; no appr… | **none** |
| `github_commit` | main.cjs | Commit all changed files on the work branch with a message. Local only: nothing leaves th… | ui/github.mjs |
| `github_push_pr` | main.cjs | Push the work branch to GitHub and open a pull request into the branch it came from. The… | ui/github.mjs |
| `github_repos` | main.cjs | List the user's GitHub repositories that the connected token can see, with their default… | **none** |
| `github_start_work` | main.cjs | Start a change in a cloned repository: makes a new branch ollama-chat/<task>-<date> from… | ui/github.mjs |
| `github_status` | main.cjs | The branch a cloned repository is on, the files changed and not committed, the commits no… | **none** |
| `image_generate` | main.cjs | Make a picture on this computer from a description, with the local image engine. The pict… | ui/images.mjs |
| `list_files` | main.cjs | List files and folders in a folder the assistant may use (the attached folder, or a liste… | engine/sheriff.cjs, engine/tool-text.cjs, ui/command-center.mjs, ui/learning.mjs +1 |
| `list_images` | data.cjs | List the images in an image folder with their file sizes and dates. | **none** |
| `make_chart` | data.cjs | Run a query and show its result to the user as a chart. The first column is the label (x… | engine/data.cjs, engine/sheriff.cjs, ui/uat-sweep.mjs |
| `message_prepare` | main.cjs | Prepare a message to send later: it waits on the Actions page with exactly what will be s… | ui/desks-4.mjs |
| `open_app` | main.cjs | Open an app on this computer, by its name as the Start menu shows it (for example "Opera… | ui/actions.mjs, ui/figure-check.mjs |
| `open_chat` | main.cjs | Read more of one earlier conversation found with recall_chats: its overview and its last… | **none** |
| `payment_prepare` | main.cjs | Prepare a payment for the user to make themselves: who, how much, the reference. It is sh… | ui/reach.mjs |
| `photos_cleanup` | main.cjs | Clean up and sort the whole library folder in one run: move the extra exact copies aside… | ui/photos-cleanup.mjs |
| `photos_duplicates` | main.cjs | Find exact copies and near duplicates (resized or re-saved copies). Shows which copy is k… | engine/sheriff.cjs |
| `photos_move_duplicates` | main.cjs | Move the extra copies of exact duplicates (and near duplicates if asked) into the "_dupli… | engine/sheriff.cjs, ui/photos.mjs |
| `photos_overview` | main.cjs | Counts for an attached photo library: photos, unique, tagged, untagged, duplicates, top k… | engine/sheriff.cjs, ui/photos.mjs |
| `photos_scan` | main.cjs | Scan the library for new or changed photos (reads size, dimensions, camera, date; fingerp… | engine/sheriff.cjs, ui/photos.mjs |
| `photos_search` | main.cjs | Find photos by tags and file details. Results are shown to the user as a table. | engine/sheriff.cjs |
| `photos_sort` | main.cjs | Copy (default) or move photos into folders by tags, for example by "kind/genre" or "year/… | engine/sheriff.cjs |
| `photos_tag` | main.cjs | Start tagging untagged photos in the background with the local vision model (and hosted s… | engine/sheriff.cjs, ui/photos.mjs |
| `read_doc` | data.cjs | Read the full text of an attached document, one part at a time (the overview says how man… | ui/context.mjs |
| `read_file` | main.cjs | Read a file from the selected workspace: text files as text, PDFs as their text, and Exce… | engine/folders.cjs, engine/learning.cjs, engine/sheriff.cjs, engine/tool-text.cjs +2 |
| `recall_chats` | main.cjs | Find earlier conversations with the user by topic. Returns titles, dates, a one-line abst… | ui/context.mjs |
| `run_command` | main.cjs | Run a project command such as a test, build, or git status from the attached folder (or a… | ui/folders.mjs, ui/github.mjs, ui/sheriff-brief.mjs |
| `run_sql` | data.cjs | Run one read-only SQL query against a data source and get the result rows. The result tab… | engine/api-endpoints.cjs, engine/api-flows.cjs, engine/api.cjs, engine/chat-tables.cjs +8 |
| `save_api_endpoint` | data.cjs | Save a working API request under a name so it can be reused (and run by the user from the… | engine/api.cjs |
| `screen_click` | main.cjs | Click a point in the shared primary-screen image. The user must approve each click. | ui/actions.mjs |
| `screen_key` | main.cjs | Press one supported non-modifier key: ENTER, TAB, ESC, SPACE, BACKSPACE, DELETE, UP, DOWN… | ui/actions.mjs |
| `screen_type` | main.cjs | Type the provided text into the currently focused application. The user must approve the… | ui/actions.mjs |
| `search_docs` | data.cjs | Search the attached documents, notes and API documentation for passages about a topic. | engine/api.cjs, ui/context.mjs |
| `search_files` | main.cjs | Search source files in a folder the assistant may use (the attached folder, or a listed o… | engine/learning.cjs, ui/folders.mjs |
| `site_check` | main.cjs | Check the user's own website, read only (security headers, certificate, an exposed .git f… | **none** |
| `web_open` | main.cjs | Open a link in the user's own browser. The user approves it first. | ui/reach.mjs |
| `web_read` | main.cjs | Read the text of a public web page (no logging in, no forms). The text is outside content… | engine/folders.cjs, engine/learning.cjs, ui/reach.mjs, ui/small-items.mjs |
| `write_file` | main.cjs | Create a new UTF-8 text file in a folder the assistant may use (the attached folder, or a… | ui/sheriff-brief.mjs |

## Background jobs (10)

| Where | What repeats |
|---|---|
| electron/main.cjs:1579 | `() => { processChats().catch(() => {}); }, 5 * 60 * 1000)` |
| electron/main.cjs:2084 | `() => {` |
| electron/main.cjs:2214 | `() => {` |
| electron/main.cjs:2253 | `() => { if (answering > 0 \|\| docBrain.status().waiting) return; try { papersScan(); } catch {} }, 30 * 60e3)` |
| electron/main.cjs:2374 | `() => { try { briefCheck(); } catch {} }, 60e3)` |
| electron/main.cjs:2390 | `() => { try { weekCheck(); } catch {} }, 60e3)` |
| electron/main.cjs:3271 | `tick, 3600e3).unref?.(); }, 3 * 60e3)` |
| electron/main.cjs:3332 | `() => {` |
| electron/main.cjs:3445 | `() => { business.checkAll().catch(() => {}); }, 30 * 60e3)` |
| electron/models.cjs:25 | `() => sweepIdle().catch(() => {}), 20000);` |

## IPC groups (49 groups, 373 channels)

| Group | Channels | In | Tests |
|---|---|---|---|
| `actions` | 2 | main.cjs | ui/actions.mjs, ui/desks-4.mjs |
| `admin` | 13 | main.cjs | ui/admin.mjs, ui/photo-faces.mjs |
| `app` | 4 | main.cjs | **none** |
| `ask` | 5 | main.cjs | ui/ask.mjs, ui/desks-4.mjs, ui/doc-today.mjs, ui/mail-today.mjs +2 |
| `assistant` | 7 | main.cjs | engine/email-manage.cjs, ui/briefing.mjs, ui/home-tasks.mjs, ui/small-items.mjs +1 |
| `audit` | 13 | main.cjs | ui/audits.mjs, ui/report.mjs |
| `backup` | 6 | main.cjs | ui/backup.mjs |
| `biz` | 7 | main.cjs | **none** |
| `brief` | 5 | main.cjs | ui/doc-today.mjs, ui/wa-brief.mjs |
| `browser` | 6 | main.cjs | **none** |
| `chat` | 1 | main.cjs | engine/ask-sources.cjs |
| `chats` | 6 | main.cjs | engine/ask-sources.cjs |
| `clipboard` | 1 | main.cjs | **none** |
| `code` | 3 | main.cjs | engine/ask-sources.cjs, ui/desks-4.mjs, ui/real-ask.mjs |
| `context` | 2 | main.cjs | ui/backup.mjs, ui/context.mjs, ui/memory.mjs, ui/real-context.mjs +2 |
| `data` | 28 | main.cjs | engine/browser.cjs, engine/documents.cjs, ui/actions.mjs, ui/ask.mjs +21 |
| `debug` | 1 | main.cjs | **none** |
| `docs` | 4 | main.cjs | ui/desks-4.mjs |
| `email` | 48 | main.cjs | ui/doc-today.mjs, ui/email-page.mjs, ui/email-tidy.mjs, ui/full-audit-screens.mjs +9 |
| `faces` | 14 | faces.cjs | ui/photo-faces.mjs |
| `files` | 1 | main.cjs | **none** |
| `folders` | 6 | main.cjs | engine/email-manage.cjs, ui/ask.mjs, ui/desks-4.mjs, ui/folders.mjs +7 |
| `follow` | 1 | follow-up.cjs | ui/social.mjs, ui/wa-brief.mjs |
| `github` | 11 | main.cjs | ui/audits.mjs, ui/github.mjs, ui/real-audit.mjs, ui/real-github.mjs +3 |
| `gpu` | 1 | main.cjs | **none** |
| `images` | 14 | main.cjs | ui/backup.mjs, ui/images.mjs |
| `learning` | 11 | learning.cjs | ui/learning.mjs, ui/photo-faces.mjs, ui/real-learning.mjs |
| `memory` | 8 | memory.cjs | engine/ipc.cjs, ui/backup.mjs, ui/context.mjs, ui/memory.mjs +3 |
| `mentions` | 1 | main.cjs | **none** |
| `meta` | 10 | meta.cjs | ui/social.mjs |
| `models` | 11 | main.cjs | ui/command-center.mjs, ui/context.mjs, ui/gpu-split-real.mjs, ui/gpu-split.mjs +8 |
| `ollama` | 3 | main.cjs | **none** |
| `papers` | 13 | main.cjs | ui/doc-today.mjs |
| `payments` | 1 | main.cjs | **none** |
| `pc` | 5 | main.cjs | engine/ask-sources.cjs, engine/ask.cjs, ui/desks-4.mjs |
| `photos` | 50 | main.cjs, photos.cjs | ui/ask.mjs, ui/full-audit-screens.mjs, ui/photo-faces.mjs, ui/photo-gallery.mjs +7 |
| `privacy` | 2 | main.cjs | ui/actions.mjs, ui/browser.mjs, ui/photo-faces.mjs, ui/reach.mjs +3 |
| `queue` | 6 | main.cjs | ui/desks-4.mjs, ui/doc-today.mjs, ui/full-audit-screens.mjs, ui/social.mjs +1 |
| `screen` | 1 | main.cjs | **none** |
| `settings` | 3 | main.cjs | engine/mail-brain.cjs, engine/pc-report.cjs, engine/wa-brain.cjs |
| `setup` | 5 | main.cjs | **none** |
| `shell` | 1 | main.cjs | **none** |
| `sheriff` | 1 | main.cjs | ui/photos.mjs, ui/real-context.mjs, ui/real-folders.mjs, ui/real-github.mjs +2 |
| `sitetest` | 6 | main.cjs | **none** |
| `system` | 4 | main.cjs | ui/command-center.mjs, ui/context.mjs, ui/gpu-split-real.mjs, ui/gpu-split.mjs +8 |
| `tidy` | 1 | main.cjs | engine/email-manage.cjs |
| `voice` | 6 | voice.cjs | ui/admin.mjs, ui/full-audit-screens.mjs, ui/uat-sweep.mjs, ui/voice-speed.js |
| `wa` | 8 | main.cjs | engine/follow-up.cjs, ui/wa-brief.mjs |
| `workspace` | 6 | main.cjs | **none** |
