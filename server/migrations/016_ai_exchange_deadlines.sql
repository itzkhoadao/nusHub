ALTER TABLE ai_messages ADD COLUMN processing_expires_at timestamptz;
UPDATE ai_messages SET processing_expires_at=updated_at+interval '5 minutes'
WHERE role='assistant' AND delivery_status='processing';
CREATE INDEX ai_messages_processing_expiry ON ai_messages(processing_expires_at)
WHERE role='assistant' AND delivery_status='processing';
