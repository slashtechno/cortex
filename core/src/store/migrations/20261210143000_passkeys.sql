-- migrate:up

-- Passkeys sign in alone. Each works only on the address (`rp_id`) it was made on; `transports` is a JSON list.
CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  home_id TEXT NOT NULL REFERENCES home(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  name TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);

-- migrate:down
DROP TABLE passkeys;
