UPDATE group_banned_words SET whole_word = true WHERE NOT whole_word;
UPDATE group_automod SET version = version + 1 WHERE group_name IN (SELECT DISTINCT group_name FROM group_banned_words);
INSERT INTO group_automod (group_name, version)
    SELECT DISTINCT group_name, 1 FROM group_banned_words
    ON CONFLICT (group_name) DO NOTHING;

ALTER TABLE timeouts ADD COLUMN created_at timestamptz DEFAULT now() NOT NULL;

CREATE INDEX timeouts_recent_idx ON timeouts (group_name, created_at DESC, user_id DESC);
CREATE INDEX bans_recent_idx ON bans (group_name, banned_at DESC, user_id DESC);
CREATE INDEX group_banned_words_recent_idx ON group_banned_words (group_name, created_at DESC, normalized DESC);
