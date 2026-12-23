# Developer guide

## Layout

| Path | Holds |
| --- | --- |
| `src/server.ts` | Boot and shutdown only |
| `src/app.ts` | Fastify setup: security hooks, limits, views, route registration |
| `src/routes/` | HTTP only: read the request, call a function, render |
| `src/functions/` | All rules and SQL. The API and MCP server call these, not repeat them |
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

**Lists people assemble use `curatedList`** (stars, forks, favorites, collections, links, notifications). It takes a
*curator*: another person's unlisted blueprint is left out, so adding it to a list cannot publish its address.
The filter runs when the list is read, so a blueprint made private later disappears from old lists too.

**Two counters guard saves.** `current_version` counts changes to the graph text (what people browse).
`revision` counts every save, so two collaborators changing only titles or tags also collide. The editor sends
both; a client that sends only `base_version` (the M3 API may) still gets the graph-text check.

**Collaborators edit, owners manage.** `getBlueprint` returns `isOwner`, `isCollaborator` and `canEdit`.
`updateBlueprint` replaces a collaborator's visibility and project with the stored ones.

**Action functions take a blueprint row from `getBlueprint`** (`star`, `addComment`, `addImage`...), so the
"may they see it" check happens once, in the route's first line. Never pass a row you read some other way.

**Votes** (`votes`, value 1 or -1) are summed on read as `score`, leaving out banned users, like star counts. The
form sends the value wanted (0 takes it back), so a repeated submit cannot flip a vote.

**Followers are told once.** `blueprints.announced` flips the first time a blueprint is publicly listed by a
create, save or fork. Making a whole workspace public later sends nothing, which avoids a flood.

**Images are not static files.** They live in `DATA_DIR/media` and are served by a route that runs the
visibility check; `/uploads/` (avatars) is public. Cleanup removes files no row points to.

**Screenshots on the create form** (`createWithImages` in `functions/extras.ts`). Files are written first and
removed if the save throws; the image rows go in the same transaction as the blueprint. They have no address
until then, so the description holds `](image:2)`, which `createBlueprint` replaces. Limits are in `libs/images.ts`.

**Multipart is opt-in per route** (`config: { multipart: true }`). Its body is not parsed when the CSRF hook runs,
so such a route must call `checkCsrf` itself and every other route rejects multipart with 415.

**Maintainer two-factor** (`functions/two-factor.ts`, `libs/totp.ts`). A totp account gets no session until
the code is accepted; in between it holds only a signed five-minute cookie. `sessionUser` treats `admin`
without a totp key as a normal user, so no route needs its own check. `ADMIN_KEY` enrols but never resets:
a stolen key cannot take over an enrolled account. Keys are stored in the database, so backups hold them.

**An event's delegate pin** (menu events in `catalog.js` write it too; `check:paste` wires one to a timer) is a normal pin row placed in the header (`titlePin` in `kinds.js`), so wires and the editor
find it like any other. `thumbnail.ts` places the same dot by its own numbers: keep them equal to `.gv-title-pin`.

**Container pins** use the engine's `Graph/ArrayPin_*` pictures (not the `_VarA` ones, which are arrowheads) and the
variable list's set and map icons. A Map is two layers, key colour and value colour. `resolveWildcards` (`kinds.js`)
gives unresolved wildcard pins the wired type on the parsed pins only, never in the text; `thumbnail.ts` calls it too.

**Control Rig graphs** (`public/js/viewer/rigvm.js`) use a different text from Blueprints: UObject export of
`URigVMController::ExportNodesToText`. Every pin is its own nested block, sub pins inside, each written twice (an empty
`Class=` declaration, then the values); wires are `RigVMLink` blocks naming pin paths (`GetXf.Transform.Translation`);
order comes from the `Pins(n)` and `SubPins(n)` lists. `parseNodes` hands such text to `parseRig`, which returns the
same nodes and pins as a Blueprint, so the summary, diff, thumbnail and viewer need little of their own. A pin that goes
both ways (execute, reroute) becomes two, the output one with `>` on its id. A sub pin shows when its parent is expanded
or it is wired. The graph is view only (`rigged` in `editor.js`): the editor's operations rewrite Blueprint lines.
Not drawn: the inside of collapsed nodes, function bodies. `test/fixtures/control-rig.txt` is real UE 5.9 output, made
with a headless `-run=pythonscript` that builds a Control Rig and calls `export_nodes_to_text`.

**Advanced pins** (`shownPins` in `kinds.js`, used by the viewer and `thumbnail.ts`) follow the node's
`AdvancedPinDisplay` line. The arrow only changes the view, never the text, so copy and Unreal paste are unaffected.
The starter Print String in `catalog.js` mirrors the engine export; `test/advanced-pins.test.ts` compares the two. `test/engine-pins.test.ts` does the same pin-name check for Set Actor Location, Delay, Get Player Character and Integer64 To String; add a node there when you hand-write another.

**Colour pins** (`swatch.js`): a `LinearColor` pin draws as `.gv-swatch`; the click in `editor.js` opens an `<input type=color>` and writes the pick through `setValue`, keeping the alpha. Values are linear, the swatch is sRGB.

**Split pins** (`splitPin` and `recombinePin` in `edit.js`) follow `UEdGraphSchema_K2::SplitPin`: the parent gets
`bHidden=True` and `SubPins=(Node PinId,...)`, and the parts follow it with `ParentPin=Node PinId`, a
`LOCGEN_FORMAT_NAMED` display name (read by `readText` in `parse.js`) and defaults split from the parent. A Rotator's
value is written Pitch, Yaw, Roll but its parts are Roll, Pitch, Yaw. A Transform's parts start from
`MakeTransform`'s own defaults and are not put back into its value on recombine, as in the engine. Code that asks
"what type is this Get or Set" uses `variablePin`, since the parts are numbers. `pasteNodes` renames the node inside
both lists. Only Vector, Rotator and Transform are offered; other structs' parts are not in the pasted text.
Checked 2026-12-21: UE 5.9 imports the text (inputs, outputs, nested, wired parts) with the same pins as its own split.

**Function inputs and outputs** (`signature.js`, window in `params.js`) follow `UK2Node_EditablePinBase`: each is a pin
plus a `CustomProperties UserDefinedPin` line, and Unreal rebuilds the pin from the line. Lines are rewritten from
the pins after each change, keeping an unchanged one (and its default). Inputs are the entry's outputs, outputs
are every Return node's inputs. A node whose `FunctionReference` names a `MemberParent` is inherited and locked.
Calls elsewhere are left alone: they live in other graphs with their own undo history. Checked 2026-12-21 by
import and compile in UE 5.8: entry, Return and custom event with every offered type. Two engine behaviours: a
graph that has an entry drops a pasted one, and `PostPasteNode` turns the parts of a split pin on these nodes
into extra parameters.

**Reroutes** are plain CSS (`.gv-knot` in `viewer.css`), not an engine image: the node box is the pill and
`.gv-dot` in its middle is both the wire end and the handle `editor.js` connects from. Drag the pill to move it.

**Save as image** (`public/js/viewer/image.js`) copies the node layer into an SVG `foreignObject` and draws it
on a canvas. Such an image may load nothing, so styles and engine pictures are inlined first. A new CSS file
address works by itself; a web font or cross-origin picture would not.

**Copy counts** (`countCopy` in `functions/blueprints.ts`). The copy buttons post to `/blueprint/:slug/copy`, or
`/embed/:slug/copy` from an embed, which has no cookies and so no CSRF token and sees only what a signed-out visitor
may. The route is rate limited, and one address counts once a day per blueprint (in memory, so a restart forgets);
the owner never counts. A new copy button for graph text needs the `gv-copy-node` class or its own call to `count()`
in `graph-viewer.js`.

**Embeds are anonymous.** `/embed/` sets no cookie, reads no session and is the only page other sites may frame.

**An embed's start view** is in its address (`public/js/viewer/view.js`, shared by the route and the page):
`graph` (a name), `x`, `y` (graph units at the middle of the frame, so any iframe size shows the same spot) and
`zoom`. Bad values are dropped and large ones clamped. With any of them the reader's last-open graph is ignored.

**Link preview thumbnails are drawn by us** (`functions/thumbnail.ts`, pixel shapes in `libs/canvas.ts`): no native
image library. Text uses our own stroke font (`libs/font.ts`, printable ASCII only; other letters show as `?`).
Titles, colours, pin names and wire curves come from the viewer's modules (`kinds.js`, `wires.js`), so keep those free
of browser-only code. Node sizes are estimated, so they differ a little from the page. A graph is never drawn below
1.5 pixels per unit: a big one shows its first event, so the text stays readable in a chat window. Node, wire and
comment counts are capped because a crafted paste would otherwise stall the server (about 1 s at the 1 MB limit).
Cached in memory by blueprint and version.

**Node settings are keyed by what a node points at** (`functions/nodes.ts`, `linkKey` in `parse.js`). A link
belongs to the called function or cast class, so it survives new versions, and it is read through `curatedList`
so it never reveals a blueprint the viewer may not see.

**The editor changes text, not a model** (`public/js/viewer/edit.js`). The paste is the source of truth: each
operation rewrites only the `LinkedTo`, position and name lines it must, so everything the viewer does not
understand survives and the result still pastes into Unreal. `editor.js` holds the mouse and keyboard side.
The type rules in `whyNot` are deliberately simple; Unreal has the final say when the nodes are pasted. It does
refuse what Unreal would certainly drop: a second enum or a plain byte into an enum pin, a plain Object into a
narrower class, and a single value into an array function's array pin (or an array into its item).

**Comment bubbles** (`setComment` in `edit.js`, `annotate` in `editor.js`) write `NodeComment` and
`bCommentBubbleVisible` at the node's own depth. A material node gets `Desc` on its expression too, since the
material editor rebuilds comments from it. Comment boxes are left alone: their `NodeComment` is the title.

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

**Material styling** follows the editor's source, not guesses. `npm run sync:engine-style` writes each
expression's title colour (`MATERIAL_TINTS`, the rules of `UMaterialGraphNode::GetNodeTitleColor` over the class
headers) and fixed caption (`MATERIAL_CAPTIONS`); captions built from values are worded in `materialLook`
(`kinds.js`). Pins are coloured by category (`required` white, `optional` grey, `mask` by channel) and every data
wire is thin and white. A material node's values are shown, not edited: they live on the expression, not the pin.
Not drawn: the rendered previews (only constant colours are known), value type colours (copies carry no types),
and which result inputs the material's settings switch off (unwired Opacity is greyed).

**Pasting into Unreal is checked in Unreal**: `npm run check:paste -- "<engine folder>"` builds the Add node menu's
nodes, some wired graphs, Designer edits and widget events with the viewer's own code, pastes them into scratch assets
(`-run=PasteCheck` in `tools/ue-export`) and compares what arrived. Add a case when you hand-write a node or change
`layout.js`. It takes every tenth node of the engine list; `--all-engine-nodes` takes all. It also rewrites
`test/fixtures/designer-copy.txt`, a Designer copy written by Unreal. It does not open an editor window: the Designer's
and material editor's own paste steps are repeated in `PasteCheckCommandlet.cpp`.

Results on 5.9 (2026-12-22). Every hand-written node, event and Designer case pastes as written. What Unreal does by
itself, and the site cannot change:

- An operator (`+ - * / > < ==`) with no wire and only zero values arrives untyped, like one dragged from Unreal's
  menu, and takes its type from the first wire. A value that is not zero keeps the type.
- A material's result node is never pasted, nor are the wires into it.
- A Designer slot needs its `Parent="..."` line, or the child lands outside its panel (fixed in `slotBlock`).
- Of the engine's list: editor-only functions do not paste into an ordinary Blueprint, and a few nodes lose a
  default (`SkipHidden` on ForEach enum, the unnamed pin of some Switch nodes, some struct defaults). The untrimmed
  export fails the same way.

**Edited and converted graphs were pasted back** (2026-12-22, UE 5.9 headless, compiled, pins, links, values and
comments compared): move, wire and rewire, delete, duplicate, comment and uncomment on the fixtures (Blueprint and
material); every automatic conversion node in an event and a function graph; Add pin on Make Array, Set and Map;
reroutes; typed values, including every entry of the engine's enum dropdowns; comparison and pin type conversion;
array, loop and delegate wires. This was a one-off run, not part of `check:paste`. The same run on 5.8 matched,
apart from some enum dropdown cases on nodes from the 5.9 list whose enum or node 5.8 does not have. Unreal's own limits:

- A converted operator with no wire and only zero values arrives untyped, as above.
- The site lets a class wire into a narrower one (an Actor into a Character pin), as it does not know the class
  tree. Unreal keeps the wire and reports a compile error; drag it again there to get the cast.
- `preview.txt` is hand written with short pin ids, which Unreal cannot read; the run gave them real ones.

**Corner badges** (server only, client only, latent, interface). Pasted text does not carry function flags,
so the export also writes `public/js/viewer/engine-corners.js` from them. Your own project's functions get
no server or client badge. Interface events are recognised by name (`BPI...` or `...Interface`).

**Designer preview** (`layout.js` computes boxes, `designer.js` draws). A simplified Slate layout: canvas,
overlay, boxes, alignment, padding. Fonts and textures are not measured. `fill` colours images, borders and
buttons without a texture (brush tint times the widget's own colour, linear to sRGB); widgets are drawn in
document order, canvas children by `ZOrder`. Moving rewrites only the slot's
`Padding` or canvas `Offsets`.
A lone widget pasted into an empty Designer is kept as copied; `onCanvas` puts it on a new Canvas Panel only
when another widget is added. A layout panel at the top (`PANELS`) is never wrapped.

**Restoring a backup** (Admin, Backup). `restoreBackup` copies the chosen file, migrates the copy, backs up the
current data, then replaces every table in one transaction while the site runs, and signs everyone out.
Refused if the file is damaged, from a newer schema or has no admin. Images in `DATA_DIR/media` are not in
backups.

**One parser for page and server** (`public/js/viewer/parse.js`, re-exported by `functions/graph.ts`). The
summary, diff, thumbnail and asset matching read the same nodes as the viewer. Keep its regexes
linear: the input is whatever someone pasted (there is a timing test). The engine-version table is short on
purpose; add a line only for a feature you know an older editor cannot read.

**CSRF token = HMAC(secret, visitor cookie | session cookie).** Nothing to store, and it works before sign-in.
Every POST needs `_csrf`. Multipart handlers must call `checkCsrf` themselves, and the token field must come
before the file in the form.

**Rate limits** are per address (`tight()` on a route, 300/min otherwise) and in memory. Failed logins are also
counted per account (`libs/limiter.ts`). The window is short so nobody can lock a user out for long.
With a proxy, `TRUST_PROXY=true` is required.

**Google sign-in never links by email alone.** Local email addresses are not verified, so an attacker could
register yours first and wait for you to "sign in with Google" into their account.

**Graph height** (`public/js/viewer/height.js`) holds the drag bar and the remembered height
(`bh-graph-height` in local storage) for both the blueprint page and the create/edit form.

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

## API and MCP

`functions/api.ts` is the one place both speak through: input checks, the per-account write limit and the shape of
answers. `routes/api.ts` (REST) and `routes/mcp.ts` only translate. A new operation goes in `api.ts`, then as a route,
a line in `routes/openapi.ts` (a test compares it with the routes) and a tool.

- **Keys, never cookies.** For `/api/...` and `/mcp` the hook in `app.ts` reads only the `Authorization` header and
  skips CSRF. Do not let a session cookie count there: that would let any website act for a signed-in visitor.
- A wrong key is 401 even on public reads, so a typo never quietly reads as a stranger.
- `keyActor` sets the role to `user`: a maintainer's key has no maintainer powers, since a key skips two-factor.
- Keys are stored as SHA-256. They are 256 random bits, so a slow hash would add nothing.
- Password reset and database restore delete keys (restore would otherwise revive revoked ones).
- Writes are counted per account in memory (30 per 10 minutes). Reads fall under the general per-address limit.
- Creating through the API defaults to private, unlike the web form.
- `update` merges the fields sent into the stored ones and passes the revision it read, so a save in between is refused
  rather than undone.
- Images arrive as base64 in JSON (`data`), the one form both REST and MCP can carry. `imageBodyLimit` raises the body
  limit on those two routes so a lowered `MAX_PASTE_BYTES` cannot block a 1 MB image. The rules are `extras.ts`'s, and
  `addImage` counts again inside the insert, so parallel uploads cannot pass five. The image address the API returns is
  the web route, which reads the session cookie: a key cannot download a private image.
- MCP uses `@modelcontextprotocol/server` 2.x (`createMcpHandler`), stateless, so it serves the 2026-07-28 protocol and
  the older handshake. A request with an `Origin` other than `BASE_URL`'s is refused (DNS rebinding); programs send
  none. A browser page testing `/mcp` on localhost therefore gets 403 when `BASE_URL` is the public address.

### Checked with outside clients (2026-12-22, local run, temporary `DATA_DIR`)

- Claude Code 2.1.326: the `claude mcp add` command on `/api` (run with a temporary `CLAUDE_CONFIG_DIR`, so no
  saved settings change) connects with no key, a read-only key and a write key. A wrong key shows as HTTP 401 with our
  message. A headless run (`claude -p --mcp-config <file> --strict-mcp-config`) listed the right tools for no key and
  a read-only key. It made no tool calls: the command line login had expired. Still to do.
- Official MCP client: every tool with each key, including the refusals (missing tool, stale save, secret, bad input,
  someone else's blueprint).
- Fixed then: MCP `create_blueprint` and `update_blueprint` silently dropped `video_url` (and create `expiration`), and
  a stale save answered with the web form's wording. MCP input schemas drop unknown fields without an error, so a new
  field must be added to `routes/mcp.ts` too.
- A chat assistant has to type an image's base64 itself for `add_image`, which fails for real screenshots. Scripts
  should use `POST /api/v1/blueprints/{slug}/images`.

### Load test

`npm run test:load` saves through the web forms, then gives each of `LOAD_USERS` (100) accounts a write key and has
all of them create, read, change, read and search `LOAD_EACH` (10) times over the REST API. Rate limits are off.
Measured 2026-12-22 on the local machine: 1,000 web saves in 6.5 s (p95 808 ms, two requests each); REST 2,001 writes
and 3,000 reads in 10.1 s, none lost (writes p95 369 ms, reads p95 255 ms).

## Known limits
- Windows queues about 200 new connections at once; a burst larger than that is refused before reaching the app.
  Measured: 180 users saving at the same moment, 1,800 saves, none lost (local machine, 2026-12-16).
- One instance only (local database file, in-memory limits).
- Email addresses are not verified.
- Avatars and blueprint images are not in database backups.
- The related list matches exact asset paths, so two projects with the same folder names will look related.

## Live reload

`npm run dev` restarts the server when a file in `src/` or `public/js/viewer/` changes. It watches only those
(`--watch-path`): plain `--watch` also followed every module in `node_modules`, and on Windows merely reading one
can count as a change. Never add `--env-file` to that script; `server.ts` loads `.env` itself, because the flag
makes Node watch the whole repository, database included. Outside production every page also asks `/dev/version`
once a second and reloads when a template or browser file changed or the server restarted. It holds back while a
form has typed text or a graph has unsaved edits. A tab opened before this feature needs one manual refresh.

## Unsaved work

`public/js/unsaved.js` asks before a refresh or leaving. It covers POST forms with a typed field, by comparing
them with what they held at the start; sign-in forms are skipped. A page sent back unsaved after an error puts
`data-unsaved` on its form. A box outside a form, built by a script, sets `data-was` to what it held. Graph and
Designer changes on a blueprint page are watched in `viewer/blueprint.js`. The form being sent is left out.

## Add a page
1. Function in `src/functions/` if it needs data.
2. Route in `src/routes/`, ending in `reply.page('pages/name', { title })`.
3. Template starting with `<% layout('/partials/layout') %>`. Use `<%= %>` (escaped); `<%~ %>` only for
   partials and already-sanitised HTML.
4. Test in `test/`.

## Change the database
Append a new entry to `libs/migrations.ts`. Never edit a shipped one.

## Upgrading a server

After 0.3.0:

- Run `npm ci`: the MCP server adds `@modelcontextprotocol/server` and `zod`. The database migrates itself (API keys).
- AI clients connect to `<BASE_URL>/mcp`, so a proxy must pass `/mcp` and the `Authorization` header through.
- The Docker health check now calls `/healthz`; it pointed at a page that did not exist.

To 0.3.0:

- Existing maintainers must enrol at `/admin/setup` with `ADMIN_KEY` before the admin pages open again.
  `admin:reset-2fa` covers a lost phone.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM` replace `SMTP_URL` and `MAIL_FROM`.
- The default port is now 3024, and data lives in `blueprinthub` instead of `data` (Docker volume included).
  Move your old folder before starting.
- Fixed in 0.2.0: a multipart form could skip the anti-forgery check on forms that take no file.

## Graph viewer and engine style

- Code: `public/js/viewer/` (`parse.js` is shared with the server), layout in `public/css/viewer.css`.
- Generated, do not edit: `public/js/viewer/engine-style.js`, `public/js/viewer/engine-enums.js`, `public/css/engine-style.css`, `public/img/engine/`.
- Which classes draw as pills (`VARIABLE_CLASSES`), count as function calls (`CALL_CLASSES`) or inherit a
  title colour is read from the class headers, not listed by hand.
- Refresh after an engine upgrade: `npm run sync:engine-style -- "D:\UE5 Engines\UE_5.9"`. Check the classes it lists as "decided in code" against editor screenshots.
- Engine images belong to Epic Games and are not covered by this repository's licence.

## Replication and operator menu

- `replicated` and `repnotify` are comma lists of variable names; a variable notifies only if it is in both.
- Material graphs have no replication UI: `canReplicate` (`graphs.js`) hides the form field, which is still submitted so stored names survive. The node select needs a `K2Node_Variable*`, which a material graph cannot hold.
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
