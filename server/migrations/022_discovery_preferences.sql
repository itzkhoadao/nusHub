CREATE INDEX posts_discovery_fts ON posts USING gin (to_tsvector('simple', title || ' ' || coalesce(content, '') || ' ' || coalesce(module_code, '')));
CREATE INDEX groups_discovery_fts ON study_groups USING gin (to_tsvector('simple', name || ' ' || coalesce(description, '') || ' ' || coalesce(module_code, '')));
CREATE TABLE post_bookmarks (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id, post_id)
);
CREATE INDEX post_bookmarks_recent ON post_bookmarks(user_id, created_at DESC, post_id);
CREATE TABLE notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  upvotes boolean NOT NULL DEFAULT true,
  comments boolean NOT NULL DEFAULT true,
  replies boolean NOT NULL DEFAULT true
);
