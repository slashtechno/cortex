-- People who can sign in. Nothing is shared between them: every table below belongs to one user.
CREATE TABLE users (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    admin      INTEGER NOT NULL DEFAULT 0, -- may add and remove users, and nothing more
    password   TEXT NOT NULL DEFAULT '',   -- hashed; empty until the invitation is used
    totp       TEXT NOT NULL DEFAULT '',   -- the secret of their authenticator app, if they use one
    created_at INTEGER NOT NULL
) STRICT;

-- What lets somebody in without a password: a signed-in browser, or an invitation or reset link.
CREATE TABLE tokens (
    hash       TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('login', 'invite')),
    label      TEXT NOT NULL DEFAULT '', -- the browser, for the list of signed-in devices
    push       TEXT,                     -- where to send this browser notifications, if it wants them
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE passkeys (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    public_key BLOB NOT NULL,
    counter    INTEGER NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;

-- Things a user has one of, such as the pouch server they use. Each value is JSON.
CREATE TABLE settings (
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name    TEXT NOT NULL,
    value   TEXT NOT NULL,
    PRIMARY KEY (user_id, name)
) STRICT;

-- Where models come from. The kind also decides which agent runs them; see accounts/kinds.ts.
CREATE TABLE accounts (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL,
    url        TEXT NOT NULL DEFAULT '',
    key        TEXT NOT NULL DEFAULT '', -- never leaves Cortex, not even to a box
    -- For the kind "agent": what installs, starts and signs in to a program of the user's choice, in a box.
    install    TEXT NOT NULL DEFAULT '',
    command    TEXT NOT NULL DEFAULT '',
    sign_in    TEXT NOT NULL DEFAULT '',
    reviewer   TEXT NOT NULL DEFAULT '', -- the model that checks commands in Auto, for fx. Empty means the session's own
    offer      TEXT, -- what it said it offers when last asked in a box, as JSON, so Settings need not ask
    created_at INTEGER NOT NULL
) STRICT;

-- What agents can use besides their box, such as a mail account. Cortex does the work, so passwords stay here.
CREATE TABLE connections (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL,
    data       TEXT NOT NULL,              -- JSON; what each kind keeps is in connections/store.ts
    rules      TEXT NOT NULL DEFAULT '{}', -- JSON: the tools the user turned off, or lets agents use unasked
    created_at INTEGER NOT NULL
) STRICT;

-- What the user chose for a box, and how to tell it from a later one of the same name. The boxes are pouch's.
CREATE TABLE boxes (
    user_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name     TEXT NOT NULL,
    choices  TEXT NOT NULL DEFAULT '{}', -- JSON: see boxes/store.ts
    host_key TEXT NOT NULL DEFAULT '',   -- pouch makes a new one for every box
    PRIMARY KEY (user_id, name)
) STRICT;

-- What the user wants agents to know, in every box.
CREATE TABLE memories (
    id      TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title   TEXT NOT NULL,
    text    TEXT NOT NULL,
    always  INTEGER NOT NULL -- 1 to give the text to every session, 0 to only name it
) STRICT;

-- A conversation with an agent working in a folder of a box.
CREATE TABLE sessions (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    box         TEXT NOT NULL,
    folder      TEXT NOT NULL,
    account_id  TEXT REFERENCES accounts (id) ON DELETE SET NULL,
    model       TEXT NOT NULL,
    agent_mode  TEXT,                           -- one of the modes its agent has of its own
    mode        TEXT NOT NULL CHECK (mode IN ('ask', 'auto')),
    working     INTEGER NOT NULL DEFAULT 0,     -- kept through a crash, so the work is carried on. 2: see sessions/store.ts
    seen        INTEGER NOT NULL DEFAULT 1,     -- 0 while a result has not been looked at
    archived    INTEGER NOT NULL DEFAULT 0,
    agent_id    TEXT,                           -- the agent's own name for the conversation
    agent_point TEXT,                           -- after an edit: where in it to go on from
    terminal    TEXT,                           -- while open in a terminal: the last message before that
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
) STRICT;

-- The rows of a chat, in order: messages, steps, approvals. A row changes while its step runs.
-- What data holds for each type is in sessions/items.ts.
CREATE TABLE items (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    type       TEXT NOT NULL,
    data       TEXT NOT NULL,
    created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX items_by_session ON items (session_id, id);
CREATE INDEX waiting_approvals ON items (session_id) WHERE type = 'approval' AND data ->> 'answer' = 'waiting';
CREATE INDEX message_keys ON items (data ->> 'key') WHERE type = 'user';

-- A message that is sent by itself, once or again and again. It goes to one session, or starts a new one each time.
CREATE TABLE schedules (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    text       TEXT NOT NULL,
    timing     TEXT NOT NULL,              -- "0 9 * * 1-5" to repeat, or "2027-01-31T09:00" for once
    time_zone  TEXT NOT NULL,
    session_id TEXT REFERENCES sessions (id) ON DELETE CASCADE, -- the one it goes on in, or
    start      TEXT CHECK ((start IS NULL) <> (session_id IS NULL)), -- how each new one starts, as JSON
    paused     INTEGER NOT NULL DEFAULT 0,
    next_at    INTEGER,                    -- kept, so that a time missed while Cortex was off is made up for once
    last_id    TEXT REFERENCES sessions (id) ON DELETE SET NULL, -- the session it last wrote to
    created_at INTEGER NOT NULL
) STRICT;
