CREATE TABLE IF NOT EXISTS account_nets (
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    net_hash text NOT NULL,
    first_seen timestamptz DEFAULT now() NOT NULL,
    last_seen timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (user_id, net_hash)
);
CREATE INDEX IF NOT EXISTS account_nets_net_idx ON account_nets (net_hash, last_seen);
CREATE INDEX IF NOT EXISTS account_nets_last_seen_idx ON account_nets (last_seen);

CREATE TABLE IF NOT EXISTS group_ip_bans (
    id bigserial PRIMARY KEY,
    group_name text NOT NULL REFERENCES groups(name) ON DELETE CASCADE,
    net_hash text NOT NULL,
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    by_id uuid REFERENCES streamers(id) ON DELETE SET NULL,
    banned_at timestamptz DEFAULT now() NOT NULL,
    expires_at timestamptz NOT NULL,
    lifted_at timestamptz,
    lifted_by text
);
CREATE INDEX IF NOT EXISTS group_ip_bans_live_idx ON group_ip_bans (group_name, net_hash) WHERE lifted_at IS NULL;
CREATE INDEX IF NOT EXISTS group_ip_bans_user_idx ON group_ip_bans (user_id);

CREATE TABLE IF NOT EXISTS group_ip_exempt (
    group_name text NOT NULL REFERENCES groups(name) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    by_id uuid REFERENCES streamers(id) ON DELETE SET NULL,
    at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (group_name, user_id)
);

CREATE TABLE IF NOT EXISTS ip_allow (
    id bigserial PRIMARY KEY,
    cidr cidr,
    user_id uuid REFERENCES streamers(id) ON DELETE CASCADE,
    note text DEFAULT '' NOT NULL,
    added_by text NOT NULL,
    added_at timestamptz DEFAULT now() NOT NULL,
    revoked_at timestamptz,
    revoked_by text,
    CHECK ((cidr IS NULL) <> (user_id IS NULL))
);
CREATE INDEX IF NOT EXISTS ip_allow_user_idx ON ip_allow (user_id) WHERE revoked_at IS NULL AND user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS ip_block_log (
    id bigserial PRIMARY KEY,
    at timestamptz DEFAULT now() NOT NULL,
    kind text NOT NULL,
    net_hash text,
    user_id uuid,
    group_name text,
    route text NOT NULL,
    provider text
);
CREATE INDEX IF NOT EXISTS ip_block_log_at_idx ON ip_block_log (at DESC);

ALTER TABLE chat_images ADD COLUMN IF NOT EXISTS intended_kind text CHECK (intended_kind IS NULL OR intended_kind IN ('dm', 'stream', 'group'));
ALTER TABLE chat_videos ADD COLUMN IF NOT EXISTS intended_kind text CHECK (intended_kind IS NULL OR intended_kind IN ('dm', 'stream', 'group'));
ALTER TABLE chat_audio ADD COLUMN IF NOT EXISTS intended_kind text CHECK (intended_kind IS NULL OR intended_kind IN ('dm', 'stream', 'group'));

ALTER TABLE group_join_requests ADD COLUMN IF NOT EXISTS ip_banned boolean DEFAULT false NOT NULL;
