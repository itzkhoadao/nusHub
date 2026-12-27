CREATE INDEX IF NOT EXISTS posts_public_recent_idx ON posts ((COALESCE(published_at,created_at AT TIME ZONE 'UTC')) DESC,id DESC) WHERE group_id IS NULL;
CREATE INDEX IF NOT EXISTS posts_public_popular_idx ON posts (upvotes DESC,(COALESCE(published_at,created_at AT TIME ZONE 'UTC')) DESC,id DESC) WHERE group_id IS NULL;
CREATE INDEX IF NOT EXISTS comments_post_lookup_idx ON comments(post_id);
CREATE INDEX IF NOT EXISTS message_attachments_message_lookup_idx ON message_attachments(message_id,created_at);
