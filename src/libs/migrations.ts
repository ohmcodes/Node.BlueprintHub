// Numbered, append-only. Never edit a migration that has shipped; add a new one.
export const migrations: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT UNIQUE COLLATE NOCASE,
    password_hash TEXT,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    is_guest INTEGER NOT NULL DEFAULT 0,
    bio TEXT NOT NULL DEFAULT '',
    avatar TEXT,
    theme_mode TEXT NOT NULL DEFAULT 'dark',
    theme_accent TEXT NOT NULL DEFAULT '#22d3ee',
    theme_icon TEXT NOT NULL DEFAULT 'accent',
    banned_at INTEGER,
    ban_reason TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE password_resets (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE identities (
    provider TEXT NOT NULL,
    subject TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (provider, subject)
  );
  CREATE TABLE workspaces (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','unlisted','private')),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE projects (
    id INTEGER PRIMARY KEY,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','unlisted','private')),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE blueprints (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    type TEXT NOT NULL,
    ue_version TEXT NOT NULL,
    class_tag TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL CHECK (visibility IN ('public','unlisted','private')),
    current_version INTEGER NOT NULL DEFAULT 1,
    content_hash TEXT NOT NULL,
    flags TEXT NOT NULL DEFAULT '',
    views INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    hidden_at INTEGER
  );
  CREATE INDEX blueprints_owner ON blueprints(user_id);
  CREATE INDEX blueprints_project ON blueprints(project_id);
  CREATE INDEX blueprints_hash ON blueprints(content_hash);
  CREATE TABLE blueprint_versions (
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    content TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (blueprint_id, version)
  );
  CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
  CREATE TABLE blueprint_tags (
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (blueprint_id, tag_id)
  );
  CREATE VIRTUAL TABLE blueprints_fts USING fts5(title, description, tags);
  CREATE TABLE reports (
    id INTEGER PRIMARY KEY,
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('contact','feedback')),
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE admin_log (
    id INTEGER PRIMARY KEY,
    admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  `,
  // 2: social features. `revision` counts every save; `analysed` marks rows whose asset references are stored.
  `
  ALTER TABLE blueprints ADD COLUMN forked_from INTEGER REFERENCES blueprints(id) ON DELETE SET NULL;
  ALTER TABLE blueprints ADD COLUMN fork_category_id INTEGER;
  ALTER TABLE blueprints ADD COLUMN video_url TEXT NOT NULL DEFAULT '';
  ALTER TABLE blueprints ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE blueprints ADD COLUMN announced INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE blueprints ADD COLUMN analysed INTEGER NOT NULL DEFAULT 0;
  UPDATE blueprints SET announced = 1;
  CREATE INDEX blueprints_fork ON blueprints(forked_from);
  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    UNIQUE (user_id, name)
  );
  CREATE TABLE stars (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, blueprint_id)
  );
  CREATE INDEX stars_blueprint ON stars(blueprint_id);
  CREATE TABLE comments (
    id INTEGER PRIMARY KEY,
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    deleted_at INTEGER
  );
  CREATE INDEX comments_blueprint ON comments(blueprint_id);
  CREATE TABLE collaborators (
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (blueprint_id, user_id)
  );
  CREATE TABLE links (
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    target_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    PRIMARY KEY (blueprint_id, target_id)
  );
  CREATE TABLE asset_refs (
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    ref TEXT NOT NULL,
    PRIMARY KEY (blueprint_id, ref)
  );
  CREATE INDEX asset_refs_ref ON asset_refs(ref);
  CREATE TABLE images (
    id INTEGER PRIMARY KEY,
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE collections (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL CHECK (visibility IN ('public','unlisted','private')),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE collection_items (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (collection_id, blueprint_id)
  );
  CREATE TABLE follows (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('author','tag')),
    target TEXT NOT NULL,
    PRIMARY KEY (user_id, kind, target)
  );
  CREATE INDEX follows_target ON follows(kind, target);
  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    read_at INTEGER
  );
  CREATE INDEX notifications_user ON notifications(user_id, read_at);
  `,
  // Variables the author says are replicated: a paste does not carry that setting.
  "ALTER TABLE blueprints ADD COLUMN replicated TEXT NOT NULL DEFAULT ''",
  // Other blueprints linked from calls and casts, as JSON of node key to slug.
  "ALTER TABLE blueprints ADD COLUMN node_links TEXT NOT NULL DEFAULT '{}'",
  // Replicated variables that also run an OnRep function.
  "ALTER TABLE blueprints ADD COLUMN repnotify TEXT NOT NULL DEFAULT ''",
  // Two-factor sign-in for maintainers. `totp_pending` holds a key until its first code is confirmed.
  `
  ALTER TABLE users ADD COLUMN totp_secret TEXT;
  ALTER TABLE users ADD COLUMN totp_pending TEXT;
  ALTER TABLE users ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0;
  `,
  // Default values the author typed for variables, as JSON of name to text: a paste does not carry them.
  "ALTER TABLE blueprints ADD COLUMN variable_defaults TEXT NOT NULL DEFAULT '{}'",
  // Private bookmarks, separate from stars: never counted or shown to anyone else.
  `
  CREATE TABLE favorites (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, blueprint_id)
  );
  CREATE INDEX favorites_blueprint ON favorites(blueprint_id);
  `,
  // One up or down vote per person per blueprint; the score is their sum.
  `
  CREATE TABLE votes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blueprint_id INTEGER NOT NULL REFERENCES blueprints(id) ON DELETE CASCADE,
    value INTEGER NOT NULL CHECK (value IN (-1, 1)),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, blueprint_id)
  );
  CREATE INDEX votes_blueprint ON votes(blueprint_id);
  `,
  // Times the graph text was taken with a copy button.
  'ALTER TABLE blueprints ADD COLUMN copies INTEGER NOT NULL DEFAULT 0',
  // Keys for the REST API and MCP server. Only the hash is stored; `hint` is the last four characters.
  `
  CREATE TABLE api_keys (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    hint TEXT NOT NULL,
    can_write INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX api_keys_user ON api_keys(user_id);
  `,
];
