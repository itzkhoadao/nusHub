ALTER TABLE posts ADD COLUMN module_code varchar(10);
ALTER TABLE posts ADD COLUMN module_year varchar(9);
ALTER TABLE posts ADD CONSTRAINT posts_module_identity CHECK (
  (module_code IS NULL AND module_year IS NULL) OR
  (module_code IS NOT NULL AND module_year IS NOT NULL AND topic='Modules' AND group_id IS NULL
   AND module_code ~ '^[A-Z]{1,4}[0-9]{4}[A-Z]{0,2}$' AND module_year ~ '^[0-9]{4}-[0-9]{4}$')
);
CREATE INDEX posts_module_feed ON posts(module_year,module_code,published_at DESC,id DESC) WHERE group_id IS NULL;
CREATE TABLE module_follows (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_year varchar(9) NOT NULL,
  module_code varchar(10) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,module_year,module_code)
);
CREATE TABLE topic_follows (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic text NOT NULL CHECK (topic IN ('Modules','Housing','Food','Buses','Facilities','General')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,topic)
);
CREATE INDEX study_groups_module_lookup ON study_groups(upper(module_code));
