CREATE TABLE merchant_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  rounds INTEGER NOT NULL,
  verifier TEXT NOT NULL,
  epoch TEXT NOT NULL DEFAULT '',
  recovery TEXT,
  verified INTEGER,
  created INTEGER NOT NULL
);
CREATE TABLE merchant_challenges (
  slot TEXT PRIMARY KEY NOT NULL,
  account TEXT NOT NULL REFERENCES merchant_accounts(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL,
  proof TEXT NOT NULL,
  sent INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX merchant_challenge_account ON merchant_challenges(account);
CREATE TABLE merchant_sessions (
  digest TEXT PRIMARY KEY NOT NULL,
  account TEXT NOT NULL REFERENCES merchant_accounts(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX merchant_session_expiry ON merchant_sessions(expires);
CREATE INDEX merchant_session_account ON merchant_sessions(account);
CREATE TABLE merchant_attempts (
  bucket TEXT PRIMARY KEY NOT NULL,
  hits INTEGER NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX merchant_attempt_expiry ON merchant_attempts(expires);
