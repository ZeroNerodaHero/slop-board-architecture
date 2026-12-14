CREATE TABLE group_automod (
    group_name text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    warns_before_timeout integer DEFAULT 3 NOT NULL,
    window_minutes integer DEFAULT 10 NOT NULL,
    timeout_seconds integer DEFAULT 600 NOT NULL,
    warns_before_ban integer DEFAULT 0 NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    PRIMARY KEY (group_name),
    FOREIGN KEY (group_name) REFERENCES groups(name) ON DELETE CASCADE
);

CREATE TABLE group_banned_words (
    group_name text NOT NULL,
    word text NOT NULL,
    normalized text NOT NULL,
    whole_word boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (group_name, normalized),
    FOREIGN KEY (created_by) REFERENCES streamers(id) ON DELETE SET NULL,
    FOREIGN KEY (group_name) REFERENCES groups(name) ON DELETE CASCADE
);

CREATE TABLE group_automod_warns (
    group_name text NOT NULL,
    user_id uuid NOT NULL,
    at timestamptz DEFAULT now() NOT NULL,
    word text DEFAULT '' NOT NULL,
    FOREIGN KEY (group_name) REFERENCES groups(name) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES streamers(id) ON DELETE CASCADE
);
CREATE INDEX group_automod_warns_user_idx ON group_automod_warns (group_name, user_id, at);
