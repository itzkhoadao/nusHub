-- Serialize sequence allocation per conversation and retain a durable send identity.
ALTER TABLE conversations ADD COLUMN next_message_sequence bigint NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN sequence bigint;
ALTER TABLE messages ADD COLUMN client_message_key text;
ALTER TABLE messages ADD COLUMN request_hash text;

WITH numbered AS (
  SELECT id, row_number() OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS seq
  FROM messages
)
UPDATE messages SET sequence = numbered.seq FROM numbered WHERE messages.id = numbered.id;
UPDATE conversations c SET next_message_sequence = COALESCE(
  (SELECT max(sequence) FROM messages WHERE conversation_id = c.id), 0
);
ALTER TABLE messages ALTER COLUMN sequence SET NOT NULL;
CREATE UNIQUE INDEX messages_conversation_sequence ON messages(conversation_id, sequence);
CREATE UNIQUE INDEX messages_sender_request ON messages(conversation_id, sender_id, client_message_key)
  WHERE client_message_key IS NOT NULL;

CREATE TABLE message_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  message_id uuid NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX message_outbox_pending ON message_outbox(id) WHERE published_at IS NULL;

CREATE FUNCTION assign_message_sequence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE conversations SET next_message_sequence = next_message_sequence + 1
    WHERE id = NEW.conversation_id RETURNING next_message_sequence INTO NEW.sequence;
  RETURN NEW;
END;
$$;
CREATE TRIGGER messages_assign_sequence BEFORE INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION assign_message_sequence();

CREATE FUNCTION enqueue_message_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO message_outbox(message_id) VALUES (NEW.id);
  RETURN NEW;
END;
$$;
CREATE TRIGGER messages_enqueue AFTER INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION enqueue_message_event();
