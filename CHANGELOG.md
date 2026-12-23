# Changelog

## Unreleased

- Events added from the Add node menu (Custom Event, BeginPlay, Tick) now have their delegate pin, so you can wire them to Set Timer by Event and the like.
- The editor no longer lets you make wires Unreal would refuse: mismatched enums, a plain Object into a more specific class, and a single value where an array belongs.
- Widgets added or pasted on the Designer now stay inside their canvas when you copy them into Unreal.
- Connect your own tools and AI assistants: create an API key in Settings, then search, read, post, edit, fork and star blueprints, and add or remove their images, through the REST API or the MCP server. See [API and MCP](/api).
- Paste Control Rig graphs: nodes, pins and their parts, wires, reroutes and comments are drawn like any other graph, with Copy nodes to take them back into Unreal. They are view only for now.
- Give functions inputs and outputs: while editing, press Edit inputs or Edit outputs on the function's entry, Return or custom event node to add, rename, retype and remove them, or add a Return node.
- Split Vector, Rotator and Transform pins into their parts, as in Unreal: right-click the pin (or press and hold it), and recombine them the same way. Pasted graphs with split pins show Unreal's pin names.
- Colour pins such as Print String's Text Color show a colour swatch; click it to pick another colour. Copied text keeps Unreal's format.
- Set Actor Location, Delay and the player getters from the Add node menu now have every pin Unreal gives them (Sweep, Sweep Hit Result, Teleport and the hidden ones).
- Material graphs look more like Unreal's: title colours and names per node, white wires, coloured RGB, R, G, B and A pins, values and colour previews, and comment boxes.
- Comment on any node while editing: select it and press the speech bubble button. The bubble is saved with the graph and comes along when you copy the nodes into Unreal.
- Material blueprints no longer show replication settings, which materials do not have.
- Each blueprint page shows its views and how many times it has been copied, beside the Star and Fork buttons.
- Choose where an embedded graph starts: tick the box under Embed or share to use the view you are looking at.
- Print String, line traces, Spawn Actor and other nodes fold their extra settings behind an arrow, as in Unreal, and development-only nodes say so.
- Vote blueprints up or down, see each score on its page and card, and sort search by Top score.
- Drag the bar under a graph on the Create and Edit pages to make it taller or shorter.
- Array pins show Unreal's grid of squares, and Set and Map pins their own icons, in the colour of what they hold.
- Array, Set and Map nodes look more like Unreal's: compact titles, Add pin on the Make nodes, and wildcard pins that take the wired type.
- "What this graph needs" says which variables are arrays, sets or maps.
- Add up to five images while creating a blueprint, and place them in the description with Insert.
- Add to favorites bookmarks a blueprint just for you, listed in the Favorites tab of your library.
- Refreshing or leaving a page with unsaved work now asks first, so typed text and graph changes are not lost by accident.
- A blueprint link in Discord and elsewhere now shows a close-up of the graph, with node names, pin names, wires and comments.
- Build a graph in the browser without opening Unreal: right-click the graph or press + to add nodes, then wire them.
- Reroute nodes are rounded, with a white dot to wire from.
- Events carry their red delegate pin in the title bar, where Unreal has it.
- Nodes wear Unreal's corner icons: interface calls and events, server-only, client-only and latent.
- Search thousands of Blueprint and material nodes from Unreal 5.9 in the Add node menu.
- Wiring two different types, such as an integer to a string, adds the conversion node for you.
- Start a material graph or a Widget Blueprint from the Create page.
- Widget Blueprints have a Designer: add or paste widgets, drag them into place, and use them as variables in the graph.
- The Designer shows the colour and transparency of images, borders and buttons that have no texture.

## 0.3.0: graph viewer and editor (2026-12-17)

- Our own graph viewer, drawn like Unreal's: node shapes, colours, icons, pins, comments and enum names.
- Edit graphs in the browser: move, wire, delete and paste nodes, undo and redo, and save a new version.
- Change values on the graph: checkboxes, text and number boxes, enum lists and a node's raw text.
- Keep event graphs, functions, macros, the widget designer and C++ files in one blueprint.
- New graph types: function, function library, macro library and Widget Blueprint.
- Link calls, casts and macros to other blueprints, and mark variables Replicated, RepNotify or with a default value.
- Save a graph as a PNG, switch wire styles, go fullscreen, and see what a pin is by hovering it.
- Download your data or delete your account; cards and sections fold on phones.
- Feedback opens a GitHub issue form; longer terms of service and privacy policy.

## 0.2.0: social (2026-12-16)

- Stars and forks, filed in your own categories; comments; most starred and most discussed lists.
- Collaborators who can edit a blueprint with you, with a node-by-node comparison between versions.
- Related blueprints, suggested from shared assets or linked by hand.
- Images, video links, embed code, save as image and link preview cards with a picture of the graph.
- A list of the variables, functions and assets a graph needs, and the oldest engine that takes it.
- Shareable collections; follow authors and tags and get notifications.

## 0.1.0: core site (2026-12-16)

- Paste Unreal graphs and view them in the browser: Blueprint, Material, Animation, Behavior Tree, Niagara, MetaSound, PCG.
- Accounts, guest access and optional Google sign-in.
- Workspaces and projects, with public, unlisted and private visibility.
- Version history with protection against overwriting someone else's save.
- Search by text, type, engine, class, tag and author.
- Dark and light themes with your own accent and icon colors.
- Maintainer tools: bans, reports, cleanup, backups.
- Rate limiting on every page, with tighter limits on forms.
