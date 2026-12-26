ALTER TABLE message_outbox ADD COLUMN lease_token uuid;
ALTER TABLE message_outbox ADD COLUMN lease_until timestamptz;
ALTER TABLE message_outbox ADD COLUMN attempts integer NOT NULL DEFAULT 0;
ALTER TABLE message_outbox ADD COLUMN available_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE message_outbox ADD COLUMN failed_at timestamptz;
