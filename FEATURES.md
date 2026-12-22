# Features

## Done (Milestone 1)

**Graphs**: paste and view 11 graph types (function, function library, macro library and Widget Blueprint included), resizable and fullscreen viewer (the create and edit pages resize too), copy nodes, view and copy counts, versions.

**C++**: `.h` and `.cpp` files inside a blueprint, with syntax colours, **Copy code**, and jumps from call and variable nodes to the declaration.

**Whole blueprints**: event graphs, functions, macros and the widget Designer hierarchy nested in one blueprint, with a graph list, tabs, breadcrumb and double-click a call to go to its function, macro or event node.

**Accounts**: register, sign in, password reset, guest accounts with upgrade, Google sign-in (needs credentials), bio and avatar.

**Organising**: workspaces, projects, public/unlisted/private, expiry, tags, class tag, Markdown description.

**Finding**: full-text search with filters, newest or most viewed, popular tags, public profiles.

**Look**: dark/light, accent and icon colors, mobile-friendly layout with foldable blueprint cards and page sections.

**Your data**: download everything as JSON, delete your account.

**Pages**: landing (features, latest blueprints, changelog), portal, how-to, terms, privacy, contact, feedback (GitHub issue form), Discord link.

**Maintainers**: enrolment with a deployment admin key, two-factor sign-in, ban/unban, report and anomaly queue, hide/delete/restore, cleanup with preview, scheduled and manual backups, JSON export, inbox, action log.

**Safety**: rate limits, login failure cap, CSRF tokens, strict CSP, secret scan on paste, size limit, image type check.

## Done (Milestone 2)

**Social**: stars and forks with your own categories, private favorites, up and down votes with a score sort, comments (Markdown), most starred and most discussed on the home page and in search, follow authors and tags, notifications.

**Together**: collaborators who can edit, stale saves refused, version history with a node-by-node comparison.

**Understanding a graph**: variables, events, function calls, project assets and modules; "needs engine X or newer"; related blueprints (shared assets or linked by hand).

**Sharing**: up to five images (added while creating or on the blueprint page, insertable into the description) and a video link, embed code (optionally starting at a chosen graph, position and zoom), link preview cards on every page (a readable picture of the start of the graph for listed blueprints), shareable collections.

**Viewer**: save the graph as a PNG, engine-style nodes, pin tooltips, comment bubbles, and a replication mark for replicated events and listed variables. Material graphs have the material editor's title colours, captions, pin colours, wires, values and colour previews. Control Rig graphs are drawn too (nodes, sub pins, wires, reroutes, comments), view only.

## Done (Milestone 3)

**API keys**: up to ten per account, read-only or read and write, shown once, revocable.

**REST API**: search, read, versions, create, edit, delete, fork, star and images (upload, list, remove) under `/api/v1`, described at `/api/openapi.json`.

**MCP server**: `/mcp`, so an AI assistant can do the same. The tools it is offered depend on the key.

## Planned

**M4 Unreal plugin**: separate repository, UE 5.6-5.9, send selected nodes.

## Graph viewer extras

- Watermark, curved or angled wires, fullscreen and reset icons
- Double right-click a node to read or edit its raw text; a card shows the whole paste
- Link function calls, casts and library macros to other blueprints
- Mark variables as replicated or RepNotify, with a link to the OnRep function (not offered for material graphs)
- Default values for variables, typed by the author: double-click a variable node, listed under "What this graph needs"
- Right-click operator nodes to convert the comparison or the pin type
- Add, rename, retype and remove a function's inputs and outputs and a custom event's inputs (common types and arrays); Add Return node; all Return nodes change together
- Split Struct Pin and Recombine Struct Pin on Vector, Rotator and Transform pins, inputs and outputs (right-click or press and hold)
- Tick and untick bool checkboxes on nodes with one click
- Edit the value of an unwired pin in place; engine enums are dropdowns
- Add node menu: start a Blueprint or material graph in the browser; search the engine's own nodes
- Conversion nodes are added when a wire joins different types
- Widget Designer preview: add, drag and delete widgets; they appear as graph variables, buttons with click events
- Designer preview shows plain colours and transparency of images, borders and buttons
- Admins can restore the database from a backup
- Graph editor: move, wire, delete and paste nodes, undo and redo, save as a new version
- Comment bubbles on nodes: add, edit and remove them from a button on the selected node
- Asks before a refresh or leaving a page throws away unsaved work
- "?" button listing the controls
- Reroute nodes: rounded, in the wire's colour, with a white connecting dot (hollow until wired)
- Delegate pins are squares; an event's own sits at the right of its title bar
- Container pins use the engine's array, set and map icons; Make Array, Set and Map have Add pin; wildcard pins take the wired type
- LinearColor pins draw as a swatch (`swatch.js`) and a click opens the colour picker; the value stays `(R=,G=,B=,A=)` text
- Advanced pins fold behind an arrow (wired ones stay shown); development-only nodes carry the banner
