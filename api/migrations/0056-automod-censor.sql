ALTER TABLE group_automod ADD COLUMN mode text NOT NULL DEFAULT 'censor' CHECK (mode IN ('censor', 'block'));
UPDATE group_automod SET version = version + 1;
