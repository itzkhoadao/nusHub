ALTER TABLE users ADD COLUMN pilot_admitted_at timestamptz;

CREATE TABLE pilot_invites (
  token_hash char(64) PRIMARY KEY,
  email text NOT NULL,
  expires_at timestamptz NOT NULL,
  redeemed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email=lower(email))
);
CREATE INDEX pilot_invites_email_idx ON pilot_invites(email);
