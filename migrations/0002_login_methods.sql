-- A login belongs to a player, independent of their public nickname and passkeys.
CREATE TABLE password_logins (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  salt TEXT NOT NULL,
  verifier TEXT NOT NULL,
  codes TEXT NOT NULL,
  version TEXT NOT NULL,
  updated INTEGER NOT NULL
);
