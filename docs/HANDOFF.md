# Handoff (2026-12-22)

## M3 done (2026-12-22)
API keys (Settings), REST API under `/api/v1`, OpenAPI at `/api/openapi.json`, MCP server at `/mcp`, guide page `/api`.
Shared logic is `functions/api.ts`; see "API and MCP" in the dev guide. `test/api.test.ts` uses the official MCP client.
Checked 2026-12-22: `claude mcp add` connects with no, read-only and write keys; every tool with each key through the
official MCP client; load test with REST traffic (results in the dev guide). Not verified: tool calls made by Claude
Code itself (its command line login had expired; run `claude auth login`, then "Checked with outside clients" in the
dev guide) and the live server behind its proxy.
Images: upload (base64), list and remove are in both (queue item 5, done). A chat assistant cannot really supply the
base64, so use the REST route for real files.
M4 (Unreal plugin) is done in its own repository, `D:\REPO\PublicREPO\UE.BlueprintHubPlugin` (commit 838d549, not pushed).
Its default site, bphub.ohmcodes.com, works only once M3 is deployed.

`npm run dev` no longer restarts forever (it watches `src/` and `public/js/viewer/` only; see the dev guide).

## Queue (2026-12-22), in order
1. Done (2026-12-22): graphs edited or converted on the site paste into Unreal, headless; three wiring rules fixed (see
   "Edited and converted graphs" in the dev guide).
2. Done (2026-12-22): Add node menu nodes, button events and Designer widgets paste into Unreal 5.9, headless
   (`npm run check:paste`; results and Unreal's own limits in the dev guide).
3. Done except fullscreen (2026-12-22): database restore, Designer save, image upload and Insert, account deletion
   all work when clicked in a browser.
4. Mostly done (see M3 above): only Claude Code's own tool calls remain.
5. Done: image upload in the API and MCP server.


## Done
Core site (M1), social (M2), and our own graph viewer and editor in `public/js/viewer/`:
engine-style nodes, wire styles, raw-text popup, move/connect/paste/delete with save as a new version,
right-click operator conversion, node links, Replicated/RepNotify, function and library graph types,
five images per blueprint. Settings has data download and account deletion (`functions/account.ts`),
blueprint cards and page sections fold on phones, and How to lists the graph controls.
One blueprint nests its event graphs, functions, macros and widget Designer (`graphs.js`, `blueprint.js`,
`widgets.js`); the vendored blueprintUE viewer is deleted. 108 tests and the type check pass. The Feedback link opens `.github/ISSUE_TEMPLATE/feedback.yml` (needs a push, and a public repo). Every page has link preview tags (`public/img/og.png`), and
the README has screenshots in `docs/screenshots/` (retake them when those pages change).

Since then: Add node menu with every core Blueprint and material node (`npm run export:nodes`, `tools/ue-export`,
`public/nodes/`), automatic conversion nodes, material graphs, Widget Designer preview with a Graph tab
(`layout.js`, `designer.js`) and admin database restore.

## Not verified
- Pasting was checked headless, not with Ctrl+V in an open editor window.
- Designer widgets added on the site before 2026-12-22 were saved without `Parent` lines and still paste outside
  their canvas; delete and add them again.
- A real function graph copied from Unreal, with its entry node, has not been tried on the site.
- Fullscreen: click it by hand in a normal browser, on a single graph and on a blueprint with several graphs.
  Automated browsers (Claude app pane, Edge and Chrome driven by script) refuse it even on a blank page.
- Folding was checked at 375px in the Claude app browser, not on a real phone.
- Docker build, Google sign-in, real SMTP (Resend), a real authenticator app, preview cards on a public host.
- Animation, Behavior Tree, Niagara, MetaSound and PCG rendering (no real samples).

## Next
- Later, owner said not now: export Animation, PCG, Behavior Tree, Niagara and MetaSound nodes (see `docs/PLAN.md`).
- Live server needs `BASE_URL=https://bphub.ohmcodes.com` (fixes blank Discord previews).
- Terms and privacy text had no legal review; the privacy page names no operator. Owner to set `CONTACT_EMAIL`, `SMTP_PASS` (Resend) and `ADMIN_KEY`, enrol 2FA at `/admin/setup`, choose a licence.

## Decisions
- Engine images are allowed only in `public/img/engine/`; regenerate with `npm run sync:engine-style`.
- Pasted text does not carry variable replication, so authors set it by hand.
- The editor changes the clipboard text itself, so copy and Unreal paste keep working.
- A pin conversion changes all inputs together (Unreal can change one).
- Guests cannot upload images.
- Port 3024; data folder is `./blueprinthub` (the old `./data` was moved there).

## Gotchas
- Save as image was checked in the Claude app browser (Chromium) only, not Firefox or Safari.
- Type checking does not catch a missing export in the viewer's JS; `test/viewer.test.ts` imports it.
- The Claude app browser shows no `confirm()` dialogs, and it is signed in as its own guest.
- Git Bash on Windows rejects very long heredoc commands; write files with the editor tool.
- `npm run dev` restarts on source changes; press Ctrl+F5 to reload viewer scripts.
- `DATA_DIR/media` holds blueprint images; back it up with the database.
- To click through on throwaway data, start `src/server.ts` from a script that sets `DATA_DIR`, `PORT` and
  `BASE_URL` first; variables already set win over `.env`.
