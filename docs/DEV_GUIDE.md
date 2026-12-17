# Developer guide

## Layout

| Path | Holds |
| --- | --- |
| `src/server.ts` | Boot and shutdown only |
| `src/app.ts` | Fastify setup: security hooks, limits, views, route registration |
| `src/routes/` | HTTP only: read the request, call a function, render |
| `src/functions/` | All rules and SQL. The API and MCP server (M3) must call these, not repeat them |
| `src/libs/` | Database, crypto, errors, mail, markdown, image check, request helpers |
| `screens/` | Eta templates |
| `public/` | CSS, browser scripts, graph viewer |
| `test/` | `node:test` suites and the load test |

No build step: Node 24 strips the types. That is why `tsconfig.json` sets `erasableSyntaxOnly`
(no enums, no constructor parameter properties) and imports end in `.ts`.

## Decisions and why

**One connection plus a queue** (`libs/db.ts`). `node:sqlite` is synchronous, but transaction callbacks are
`async`. Without the queue another request could run queries inside an open transaction. Rule: inside
`db.tx(async (q) => ...)` use only `q`. Calling `db.*` there waits for itself and hangs.

**Async interface over a synchronous driver.** So a PostgreSQL implementation can replace it. SQL is mostly
portable; FTS5, `instr`, `group_concat` and `VACUUM INTO` are not.

**Slow work stays outside transactions.** Password hashing happens first, then the write. One writer at a time
means a slow transaction stalls everyone.

**Stale saves are rejected** (`updateBlueprint`). Editors send `base_version`. The check and the write share one
transaction, so two saves cannot both pass.

**Visibility is computed in one place** (`EFFECTIVE`, `LISTABLE` and `CURATED` in `functions/blueprints.ts`).
Every new list or read must go through `search`, `myBlueprints`, `curatedList` or `getBlueprint`. A hidden item
returns 404, not 403, so slugs are not confirmed.

**Lists people assemble use `curatedList`** (stars, forks, collections, links, notifications). It takes a
*curator*: another person's unlisted blueprint is left out, so adding it to a list cannot publish its address.
The filter runs when the list is read, so a blueprint made private later disappears from old lists too.

**Two counters guard saves.** `current_version` counts changes to the graph text (what people browse).
`revision` counts every save, so two collaborators changing only titles or tags also collide. The editor sends
both; a client that sends only `base_version` (the M3 API may) still gets the graph-text check.

**Collaborators edit, owners manage.** `getBlueprint` returns `isOwner`, `isCollaborator` and `canEdit`.
`updateBlueprint` replaces a collaborator's visibility and project with the stored ones.

**Action functions take a blueprint row from `getBlueprint`** (`star`, `addComment`, `addImage`...), so the
"may they see it" check happens once, in the route's first line. Never pass a row you read some other way.

**Followers are told once.** `blueprints.announced` flips the first time a blueprint is publicly listed by a
create, save or fork. Making a whole workspace public later sends nothing, which avoids a flood.

**Images are not static files.** They live in `DATA_DIR/media` and are served by a route that runs the
visibility check; `/uploads/` (avatars) is public. Cleanup removes files no row points to.

**Multipart is opt-in per route** (`config: { multipart: true }`). Its body is not parsed when the CSRF hook runs,
so such a route must call `checkCsrf` itself and every other route rejects multipart with 415.

**Maintainer two-factor** (`functions/two-factor.ts`, `libs/totp.ts`). A totp account gets no session until
the code is accepted; in between it holds only a signed five-minute cookie. `sessionUser` treats `admin`
without a totp key as a normal user, so no route needs its own check. `ADMIN_KEY` enrols but never resets:
a stolen key cannot take over an enrolled account. Keys are stored in the database, so backups hold them.

**Save as image** (`public/js/viewer/image.js`) copies the node layer into an SVG `foreignObject` and draws it
on a canvas. Such an image may load nothing, so styles and engine pictures are inlined first. A new CSS file
address works by itself; a web font or cross-origin picture would not.

**Embeds are anonymous.** `/embed/` sets no cookie, reads no session and is the only page other sites may frame.

**Link preview thumbnails are drawn by us** (`functions/thumbnail.ts`): coloured boxes and wires, no text, no
native image library. Cached in memory by blueprint and version.

**Node settings are keyed by what a node points at** (`functions/nodes.ts`, `linkKey` in `parse.js`). A link
belongs to the called function or cast class, so it survives new versions, and it is read through `curatedList`
so it never reveals a blueprint the viewer may not see.

**The editor changes text, not a model** (`public/js/viewer/edit.js`). The paste is the source of truth: each
operation rewrites only the `LinkedTo`, position and name lines it must, so everything the viewer does not
understand survives and the result still pastes into Unreal. `editor.js` holds the mouse and keyboard side.
The type rules in `whyNot` are deliberately simple; Unreal has the final say when the nodes are pasted.

**New nodes are clipboard text too** (`public/js/viewer/catalog.js`, window in `palette.js`). Each entry writes
one `Begin Object` block and goes through `pasteNodes`, so names, ids and undo work as for a paste. Unreal
fills in pins from the function or class a node names, so only the pins worth wiring are written. Macros
(For Loop and friends) are left out: their reference holds engine asset ids we have not checked. Material pins
have their own categories, and `whyNot` accepts any output to any input between them.

**The engine's whole node list** comes from Unreal, not from us: `npm run export:nodes -- "<engine folder>"`
compiles `tools/ue-export` (a commandlet), which spawns every core node on a scratch graph and saves what
Ctrl+C would, to `public/nodes/*.json.gz` (about 2 MB, unpacked in the browser). Needs Visual Studio; a few
minutes. Casts and animation nodes are skipped (they crash a headless editor), as are property nodes. The
editor's exit code is 1 over engine warnings, so the script checks for the output file. Like
`public/img/engine/`, this is Epic's material: the owner asked for it.

**Corner badges** (server only, client only, latent, interface). Pasted text does not carry function flags,
so the export also writes `public/js/viewer/engine-corners.js` from them. Your own project's functions get
no server or client badge. Interface events are recognised by name (`BPI...` or `...Interface`).

**Designer preview** (`layout.js` computes boxes, `designer.js` draws). A simplified Slate layout: canvas,
overlay, boxes, alignment, padding. Fonts and textures are not measured. Moving rewrites only the slot's
`Padding` or canvas `Offsets`.

**Restoring a backup** (Admin, Backup). `restoreBackup` copies the chosen file, migrates the copy, backs up the
current data, then replaces every table in one transaction while the site runs, and signs everyone out.
Refused if the file is damaged, from a newer schema or has no admin. Each backup has a `<name>.files/` folder
with hard links to `uploads/` and `media/` (files are never rewritten, so links cost no space); a restore puts
back the files that are missing and removes none.

**One parser for page and server** (`public/js/viewer/parse.js`, re-exported by `functions/graph.ts`). The
summary, diff, thumbnail and asset matching read the same nodes as the viewer. Keep its regexes
linear: the input is whatever someone pasted (there is a timing test). The engine-version table is short on
purpose; add a line only for a feature you know an older editor cannot read.

**CSRF token = HMAC(secret, visitor cookie | session cookie).** Nothing to store, and it works before sign-in.
Every POST needs `_csrf`. Multipart handlers must call `checkCsrf` themselves, and the token field must come
before the file in the form.

**Rate limits** are per address (`tight()` on a route, 300/min otherwise) and in memory. Failed logins are also
counted per account (`libs/limiter.ts`). The window is short so nobody can lock a user out for long.
With a proxy, set `TRUST_PROXY` to the proxy's address(es), e.g. `TRUST_PROXY=127.0.0.1,172.18.0.0/16`. `true` trusts any hop and lets direct clients fake their address.

**Google sign-in never links by email alone.** Local email addresses are not verified, so an attacker could
register yours first and wait for you to "sign in with Google" into their account.

**A blueprint's graphs share one text** (`public/js/viewer/graphs.js`). A `#graph <kind> <name>` line starts each
one. So there is no extra table or migration: versions, forks, export, search and the summary work unchanged,
and an unchanged function costs nothing beyond its text. Text without headers is one event graph, which keeps
old rows valid. Code that draws or edits must call `splitGraphs` first, because node positions and names repeat
between graphs. Pages call `mountBlueprint` (`blueprint.js`), which mounts one viewer per graph the first time it
is shown; a save posts all of them. `widgets.js` reads the Designer hierarchy.

**C++ files are one more section kind** (`cpp`). Anything that reads nodes skips them by itself, since they have
no `Begin Object` blocks; type detection, thumbnails and diffs filter them out explicitly. `cpp.js` colours code
and finds declarations with patterns, not a parser, so unusual formatting can miss a link.

**No third-party viewer.** Write viewer code from Unreal's clipboard text and editor behaviour, never from
another site's source.

## Known limits
- Windows queues about 200 new connections at once; a burst larger than that is refused before reaching the app.
  Measured: 180 users saving at the same moment, 1,800 saves, none lost (local machine, 2026-12-16).
- One instance only (local database file, in-memory limits).
- A confirmed email address unlocks nothing except linking Google by email; posting does not wait for it.
- The related list matches exact asset paths, so two projects with the same folder names will look related.

## Live reload

`npm run dev` restarts the server when source files change. Outside production every page also asks `/dev/version`
once a second and reloads when a template or browser file changed or the server restarted. It holds back while a
form has typed text or a graph has unsaved edits. A tab opened before this feature needs one manual refresh.

## Add a page
1. Function in `src/functions/` if it needs data.
2. Route in `src/routes/`, ending in `reply.page('pages/name', { title })`.
3. Template starting with `<% layout('/partials/layout') %>`. Use `<%= %>` (escaped); `<%~ %>` only for
   partials and already-sanitised HTML.
4. Test in `test/`.

## Change the database
Append a new entry to `libs/migrations.ts`. Never edit a shipped one.

## Upgrading a server

To 0.3.0:

- Existing maintainers must enrol at `/admin/setup` with `ADMIN_KEY` before the admin pages open again.
  `admin:reset-2fa` covers a lost phone.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM` replace `SMTP_URL` and `MAIL_FROM`.
- The default port is now 3024, and data lives in `blueprinthub` instead of `data` (Docker volume included).
  Move your old folder before starting.
- Fixed in 0.2.0: a multipart form could skip the anti-forgery check on forms that take no file.

Next release:

- `TRUST_PROXY` takes the proxy's addresses or CIDRs, comma separated. `true` still works but trusts any hop,
  so a client that reaches the port directly can fake its address and dodge rate limits.
- Failed sign-in counters no longer reset all at once when 10,000 keys were tracked (flooding with made-up
  usernames unlocked every account); expired entries are swept instead, cap 100,000.
- Google ID tokens are verified against Google's JWKS (`libs/google.ts`).
- New headers: `Permissions-Policy`, `Cross-Origin-Opener-Policy` (not on `/embed/`), `Strict-Transport-Security`
  when `BASE_URL` is https. `img-src` no longer allows `https:`; outside images in markdown render as links.
- `LOG_LEVEL` (default `warn`; `info` logs every request).
- Compose: `IMAGE` and `DATA_PATH` (see the comments in `docker-compose.yaml`). The health check now calls
  `/healthz`; it called `/health` before, so the container never turned healthy.
- `/metrics` serves Prometheus text when `METRICS_TOKEN` is set (send `Authorization: Bearer <token>`):
  request counts and time by status class, uptime, memory, database size, users and blueprints. Counters
  reset on restart. Without the token setting the path is a 404.
- Email confirmation: `/register` mails a link (`functions/verification.ts`, valid three days, resend in
  Settings). Google sign-in now links to an existing password account with the same address once that
  address is confirmed. Google accounts and finished password resets count as confirmed; the migration marks
  existing Google accounts. Cleanup removes expired links.
- `npm run typecheck` also checks the browser scripts in `public/js` (`tsconfig.client.json`, JSDoc types,
  `public/js/globals.d.ts` for `window.bhTheme`).
- Compose publishes the port on `127.0.0.1` only. Set `BIND_ADDRESS=0.0.0.0` if clients connect without a
  proxy on the same host.
- CI in `.github/workflows/ci.yml` (lint, types, tests on Node 22 and 24, image to GHCR), Dependabot, and
  Biome as linter (`npm run lint`). Node 22.18 or newer is enough.

## Graph viewer and engine style

- Code: `public/js/viewer/` (`parse.js` is shared with the server), layout in `public/css/viewer.css`.
- Generated, do not edit: `public/js/viewer/engine-style.js`, `public/js/viewer/engine-enums.js`, `public/css/engine-style.css`, `public/img/engine/`.
- Which classes draw as pills (`VARIABLE_CLASSES`), count as function calls (`CALL_CLASSES`) or inherit a
  title colour is read from the class headers, not listed by hand.
- Refresh after an engine upgrade: `npm run sync:engine-style -- "D:\UE5 Engines\UE_5.9"`. Check the classes it lists as "decided in code" against editor screenshots.
- Engine images belong to Epic Games and are not covered by this repository's licence.

## Replication and operator menu

- `replicated` and `repnotify` are comma lists of variable names; a variable notifies only if it is in both.
- `variable_defaults` is JSON of variable name to text, set with `setDefault`. It is typed by hand because the
  clipboard text has no class defaults, and it is never written into the graph text.
- `replaceNode` (`edit.js`) applies hand-edited raw text: one node, same name, since wires point at names.
- Node link keys: `call:Parent.Member`, `cast:Class`, `macro:Name` (engine macros excluded), `notify:Variable`.
- `conversions`, `convertOperator` and `convertType` in `public/js/viewer/edit.js` follow `K2Node_PromotableOperator.cpp`. Unlike the engine, a pin conversion gives every input the same type.

## Account export and deletion

`functions/account.ts`. Deletion relies on `ON DELETE CASCADE` from `users`; only `blueprints_fts` and author
follows are removed by hand (user ids can be reused). A new table that holds personal data needs a cascade (or
`SET NULL`) to `users` **and** an entry in `exportData`. The export names other people's blueprints through
`curatedList`, so it never reveals one the person can no longer open.

## Folding and small screens

`app.js` folds `.card` and `details.fold` under 600px; without JavaScript everything is open. A new section on
the blueprint page should be a `details.panel.fold` with an `id`, so links such as `#comments` open it.
The How to page renders `CONTROLS` and `EDITING` from `public/js/viewer/ui.js`; change controls there.
