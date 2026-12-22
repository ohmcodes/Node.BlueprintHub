# User guide

## Share a graph
1. In Unreal, select nodes and press Ctrl+C.
2. On the site choose **Create**. Sign in, or **Continue as guest**.
3. Click the empty graph and press Ctrl+V (the text is also under *Raw text*). Add a title, engine version, class, tags and a description (Markdown).
4. Choose visibility and project, then **Create blueprint** and share the address.

## Functions, macros and widgets
Keep a whole Blueprint under one link. On **Create** or **Edit**, paste the event graph in the first box, then press
**Add function, macro or designer** for each other graph. In Unreal open that graph, select all, copy and paste it
in its box. Type the name as it is in Unreal (a function's name is filled in when its entry node is in the paste).

On the page, pick graphs in **My Blueprint**, use the tabs and arrows, or double-click a function or macro call.
Double-clicking a call to your own custom event jumps to the event's node, even in the same graph.
**Copy nodes** takes the graph on screen.

**C++**: press the same add button and paste a `.h` or `.cpp` file (up to the paste size limit, shared with the
graphs). Name it like the file. Double-click a function call or a variable node to jump to where the file declares it.
**Copy code** takes the file on screen.

**Widget Blueprints**: paste the event graph and functions as above. For the Designer, select the widgets in the
Hierarchy, copy, and paste them in their own box. The page shows the widget tree, not the drawn layout.

## Use a graph
Press **Copy nodes**, then Ctrl+V in an Unreal graph editor. Referenced variables and assets must exist in your project.

## Viewer
Right-drag to pan (a finger on phones), scroll to zoom, drag over empty space to select nodes, Ctrl+A for all. The icons at the top right switch between curved and angled wires, reset the view and go fullscreen. Click a bool's checkbox on a node to tick or untick it, or click the value beside an unwired pin to type a new one (Enter keeps it, Esc drops it), then save the graph. Object and class pins cannot be typed. Double right-click a node to read and copy its raw text. You can also change the text there and press **Apply changes**; keep it to that one node and do not rename it. Then save the graph, or fork it first if it is not yours. Double-click a variable node to see its default value; if you can edit the blueprint, type it there and press **Save default**. Copied nodes do not carry defaults, so they are not pasted back into Unreal. If you can edit the blueprint, the same popup links a function call, cast or library macro to another blueprint (double-click that node to open it), or sets a variable to Replicated or RepNotify (RepNotify can link the blueprint with its OnRep function). Right-click an operator node to convert the comparison or the pin type; converting the type breaks the wires that no longer fit, as in Unreal. Right-click (or press and hold) an unwired Vector, Rotator or Transform pin to **Split Struct Pin** into its parts; the same menu on a part has **Recombine Struct Pin**, which drops the wires on the parts. To change what a function takes and returns, press **Edit inputs** on its entry node or **Edit outputs** on a Return node while editing (or right-click the node); **Add Return node** appears when there is none, and custom events take inputs the same way. Retyping or removing one drops its wires, and nodes that call the function are not changed. When you paste into Unreal, a function graph keeps its own entry node and ignores a pasted one, so inputs have to be added there by hand; Return nodes and custom events paste with theirs. Do not split a pin on these three nodes if you will paste them: Unreal adds each part as another input or output. Choose the graph type "function", "function-library" or "macro-library" when the paste comes from one; only function graphs with an entry node are detected. the "Raw text" card under the graph shows the whole paste. Drag the bar below the graph (or focus it and use the arrow keys) to change the height. The Create and Edit pages have the same bar, and your height is remembered.
The fullscreen icon fills the screen; Esc leaves it. The picture icon saves the whole graph on screen as a PNG, comments included.

## Images
An account can add up to five PNG, JPEG or WebP images (1 MB each), while creating a blueprint or later on its page. To show one in the description, press Insert under it (on the Create page, or in Edit later).

On the Create page, choose all the images at once. Insert writes `image:1`, `image:2` and so on, which become the real addresses when you save. If a save is refused, choose the images again.

## Editing a graph
Owners and collaborators get a pencil icon on the graph (Fork someone else's blueprint to edit your copy).

- Drag a node (or a comment by its title) to move it; this works without the pencil, and anyone can do it for their own view. Click or Shift+click to select; Delete removes.
- To comment on a node, select it and press the speech bubble button on its corner. Enter keeps the text, Shift+Enter starts a new line, Esc cancels, and emptying the box removes the bubble.
- Drag from one pin to another to connect. For nodes far apart, Shift+click the first pin, pan or zoom, and Shift+click the second (Esc cancels). Alt+click a pin to break its wires.
- Right-click empty space, or press **+**, to add a node. Search by name; variables, events, parameters and comments ask for a name or value first. You can start a whole graph this way on the **Create** page, without Unreal.
- Type two letters or more to search all the engine's nodes (Unreal 5.9, engine classes only; nodes of your project or of plugins still have to be pasted).
- Wire an integer into a string, and the conversion node is added between them.
- **Widget Blueprint** (on the Create page): the **Designer** tab adds, drags and deletes widgets, and takes Ctrl+V of widgets copied in Unreal (click the screen first); the **Graph** tab offers them as variables, and buttons offer their click events. The preview is a sketch: fonts and textures are not drawn, but plain colours and their transparency are.
- The first menu holds common Blueprint and material nodes. A graph is one kind or the other: once it holds a node, the menu offers that kind. For any other node, copy it in Unreal and press Ctrl+V over the graph or use the paste icon.
- A variable added here does not exist in your project yet: after pasting into Unreal, create it from the node's right-click menu. A material's result node shows where values go; Unreal already has its own, so wire that one after pasting.
- Ctrl+Z and Ctrl+Y undo and redo. The save icon (Ctrl+S) stores a new version; older versions stay in History.

The "?" icon lists every control.

## Organise
**My portal** lists all your blueprints. Add workspaces and projects in the left column. A workspace or project
that still holds blueprints cannot be deleted.

## Visibility
Public: listed. Unlisted: link only. Private: only you. The strictest of workspace, project and blueprint applies.

## Stars, favorites, votes, forks and comments
**Star** saves a blueprint to your library. **Fork** makes your own copy, never more visible than the original.
**Add to favorites** is a private bookmark, listed under **Library > Favorites**: it is not counted and nobody else sees it.
As with stars, another person's unlisted blueprint is not listed there unless you collaborate on it.
The up and down arrows vote on a blueprint: one vote each, click the same arrow again to take it back. The score is
ups minus downs, shown on the page and cards; search can sort by **Top score**.
Create categories in **Library** to file stars and forks. Comments accept Markdown; the writer, the blueprint
owner and maintainers can delete them. Stars, favorites, votes, comments and following need an account.

## Following and notifications
Follow an author on their profile, or a tag on its search page. **Notifications** tells you when they publish
something public, and about comments, forks, edits and invitations on blueprints you work on.

## Collections
Make one under **Library > Collections**, then use **Add to collection** on a blueprint page. Public collections
show on your profile. A collection never shows anyone something they could not open: another person's
unlisted blueprint stays hidden in it.

## Related blueprints
Blueprints using the same project assets are suggested. You can also paste another blueprint's address. A link
shows on your page; it shows on the other page only if you own both.

## Images, video, embed
Add up to five PNG, JPEG or WebP images (1 MB each) while creating a blueprint or on its page, and a video link in the editor. Videos cannot be uploaded.
**Control Rig** graphs paste the same way: in Unreal select nodes in the Rig Graph, copy, and paste into an empty box. They are view only here: change the raw text to replace one. What is inside a collapsed node or a function is not shown.

Copied nodes do not say which variables replicate. List them under "Replicated variables" in the editor and their Get and Set nodes show the replication mark. Materials do not replicate, so a blueprint of only material graphs has no such field.
**Embed or share** has the code for another website and the link
that shows a preview card in Discord, with a close-up of where the graph starts. Private blueprints have neither.

To make the embedded graph start somewhere else, pan and zoom the graph, then tick **Start the embed at the view
I am looking at now**. You can also write the address by hand: `?graph=Name&x=400&y=-120&zoom=0.75`, where
`x` and `y` are the graph position at the middle of the frame and `zoom` runs from 0.1 to 2 (1 is 1:1).
Any of them can be left out.

## What a graph needs
The page lists variables, events, functions, assets and modules found in the text, and the oldest engine that
should take it. Variables show the default value the author gave, if any. The engine is the author's choice, raised if the text uses something newer; treat it as a guide.

## Guests
Guests can post and fork. A guest account lives in your browser cookie. Choose **Save account** to keep it, or access is lost when the cookie goes.
Guests cannot post private blueprints.

## Editing
Each change to the graph text makes a new version; older ones stay readable from **History**, and **changes**
shows what differs node by node. If the blueprint changed since you opened the editor (the graph, title or
anything else), your save is stopped and your text is kept so you can compare.

If you refresh or leave a page with unsaved work (typed text, graph or Designer changes), the browser asks first.

## Editing together
The owner adds people by username under **Collaborators**. They can see it even when private, edit it, add
images and links. Only the owner deletes it, adds people, or changes who sees it and which project holds it.
Collaborators can leave at any time.

## Deleting
Deleted blueprints disappear at once. A maintainer can restore them for 30 days.

## On a phone
Blueprint cards and the sections under a graph start folded; tap the arrow or the heading to open one. On larger screens they are open and can be folded the same way. Editing a graph needs a mouse and keyboard.

## Your data
**Settings > Download my data** saves one JSON file: profile, blueprints with every version, images, comments, stars, favorites, votes, collections and follows.

**Settings > Delete my account** asks for your username (and password, if you have one). It removes your blueprints, images, comments, stars, favorites, votes and collections at once and cannot be undone. Forks other people made stay theirs; changes you saved to their blueprints stay without your name. Backups keep a copy until they rotate out. The only maintainer must promote someone else first.

## API and AI assistants
Create a key under **Settings > API keys**. It is shown once, so copy it then. A key is read-only unless you tick
**Can create, edit and delete**. Anyone holding it can act as you, so revoke any key you no longer use; resetting your
password revokes all of them. Guests need an account first.

The **API** link at the bottom of every page shows how to connect an AI assistant (MCP) and lists the REST requests.
Blueprints posted this way are private unless the request says otherwise. You can also add and remove images, with
the same limits as on the site. An AI assistant can only send small images, so use the site or the REST API for others.
Changes are limited to 30 every 10 minutes.

## Appearance
The sun button switches dark and light. The color square sets the accent. **Settings** has the icon color.

## Feedback

The **Feedback** link at the bottom of each page opens a form on GitHub. You need a GitHub account, and what you write there is public.
