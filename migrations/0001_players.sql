CREATE TABLE users (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, subject TEXT NOT NULL,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE, created INTEGER NOT NULL,
  UNIQUE(provider,subject)
);
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE oauth_states (
  hash TEXT PRIMARY KEY, provider TEXT NOT NULL, verifier TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX oauth_expiry ON oauth_states(expires);
CREATE TABLE challenges (
  nonce TEXT PRIMARY KEY, kind TEXT NOT NULL, challenge TEXT NOT NULL,
  uid TEXT NOT NULL, name TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX challenge_expiry ON challenges(expires);
CREATE TABLE credentials (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL, count INTEGER NOT NULL
);
CREATE INDEX credentials_user ON credentials(user_id);
CREATE TABLE runs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL, score INTEGER NOT NULL, good INTEGER NOT NULL,
  duration INTEGER NOT NULL, win INTEGER NOT NULL, cost INTEGER NOT NULL,
  worst INTEGER NOT NULL, failed INTEGER NOT NULL, created INTEGER NOT NULL,
  frames TEXT NOT NULL,
  PRIMARY KEY(user_id,challenge)
);
CREATE INDEX leaderboard ON runs(challenge,score DESC,created);
