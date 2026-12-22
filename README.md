# BlueprintHub

Share Unreal Engine graphs: copy nodes in the editor, paste them on the site, send a link.
Star, fork, discuss and collect them, edit them together, and embed them in other pages.
Works on phones, and every account can download its data or delete itself.
One blueprint holds its event graphs, functions, macros and, for Widget Blueprints, the Designer hierarchy.
Built on Node.js, with our own graph viewer and editor in `public/js/viewer/`.

See [FEATURES.md](FEATURES.md) and [CHANGELOG.md](CHANGELOG.md).

## How it works

**1. Copy nodes in Unreal and paste them on the Create page.**

![Create page with pasted graph text](docs/screenshots/2-paste.png)

**2. Share the link.** Readers see the graph, pan and zoom it, and press **Copy nodes** to paste it into their own project.

![A blueprint page showing the graph](docs/screenshots/3-view.png)

**3. Edit in the browser.** The pencil adds paste, undo, redo and save.
No Unreal at hand? Right-click the graph or press **+** to build a Blueprint or material graph node by node,
or start a Widget Blueprint and lay it out in the Designer.

The full node list is exported from the engine; refresh it after an upgrade with
`npm run export:nodes -- "D:\UE5 Engines\UE_5.9"`.

![The graph in edit mode](docs/screenshots/5-edit.png)

**4. The ? button lists every control.**

![The graph controls window](docs/screenshots/4-controls.png)

**It works on phones**, with foldable cards, and **your data is yours** to download or delete.

<img src="docs/screenshots/6-phone.png" alt="Explore page on a phone" width="280">

![Download and delete account in Settings](docs/screenshots/7-your-data.png)

The home page:

![BlueprintHub home page](docs/screenshots/1-home.png)

Graph screenshots include Unreal Engine node icons, which belong to Epic Games.

## API and MCP

Create a key in **Settings**, then use the REST API under `/api/v1` or connect an AI assistant to the MCP server:

```powershell
claude mcp add --transport http blueprinthub http://localhost:3024/mcp --header "Authorization: Bearer bph_your_key"
```

Both can also upload, list and remove a blueprint's images.

The running site explains both at `/api`; the OpenAPI description is at `/api/openapi.json`.

## Run locally

Needs Node 24 or newer. No database server.

```powershell
npm install
```

```powershell
npm run dev
```

Open http://localhost:3024. Data is stored in `./blueprinthub`.

To change settings, copy `.env.example` to `.env`.

## Make yourself a maintainer

1. Put a long random `ADMIN_KEY` in `.env` and restart:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
   ```

2. Register or sign in, open `/admin/setup`, enter the key and scan the QR code with an authenticator app.
3. Enter the 6-digit code. The **Admin** link appears in the header, and every later sign-in asks for a code.

Lost the authenticator? Run this on the server, then enrol again:

```powershell
npm run admin:reset-2fa -- you@example.com
```

## Email (password reset)

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM`; `.env.example` shows Resend.
With Resend, create an API key at resend.com, use it as `SMTP_PASS` and verify the domain in `SMTP_FROM`.
Without a password, reset links are printed to the server console.

## Contact address

`CONTACT_EMAIL` is optional: an address you already own, shown on the Contact page next to the form.

## Link previews and embeds

Every page has preview tags, so a pasted link shows a picture: a blueprint's own graph thumbnail when it is
listed, and `public/img/og.png` otherwise. This needs a public `BASE_URL`.

Preview cards and embed code use `BASE_URL`, so set it to the public address. Discord cannot fetch a picture
from `localhost`. Uploaded blueprint images live in `DATA_DIR/media`; copy it together with your backups.

## Google sign-in

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials) create an OAuth client of type *Web application*.
2. Add the redirect URI `<BASE_URL>/auth/google/callback`.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` and restart.

## Docker

Set `SECRET` (32+ characters) and `BASE_URL` in `.env`, then:

```powershell
docker compose up -d --build
```

The Docker files have not been built or tested yet. See [deploy/README.md](deploy/README.md).

## Tests

```powershell
npm test
```

```powershell
npm run typecheck
```

```powershell
npm run test:load
```

## Docs

- [User guide](docs/USER_GUIDE.md)
- [Developer guide](docs/DEV_GUIDE.md)
- [Plan](docs/PLAN.md) and [improvement ideas](docs/IMPROVEMENTS.md)
