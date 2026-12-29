ALTER TABLE message_outbox ADD COLUMN traceparent text;
ALTER TABLE message_outbox ADD CONSTRAINT message_outbox_traceparent_format
  CHECK (traceparent IS NULL OR traceparent ~ '^00-[a-f0-9]{32}-[a-f0-9]{16}-[a-f0-9]{2}$');
