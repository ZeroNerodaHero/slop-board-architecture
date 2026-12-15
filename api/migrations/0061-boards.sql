CREATE TABLE boards (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    belong text NOT NULL DEFAULT '',
    dont text NOT NULL DEFAULT '',
    note text NOT NULL DEFAULT '',
    hue smallint NOT NULL,
    slot_cap integer NOT NULL,
    bump_limit integer NOT NULL,
    post_max integer NOT NULL,
    images boolean NOT NULL DEFAULT true,
    strict_sfw boolean NOT NULL DEFAULT false,
    auto_archive boolean NOT NULL DEFAULT true,
    site_mods_only boolean NOT NULL DEFAULT false,
    position integer NOT NULL DEFAULT 0,
    live_count integer NOT NULL DEFAULT 0,
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT boards_hue_ok CHECK (hue BETWEEN 0 AND 359),
    CONSTRAINT boards_caps_ok CHECK (slot_cap > 0 AND bump_limit > 0 AND post_max > 0 AND post_max <= 8000),
    CONSTRAINT boards_images_on CHECK (images),
    CONSTRAINT boards_slug_ok CHECK (slug ~ '^[a-z0-9]{1,32}$')
);
CREATE INDEX boards_live_idx ON boards (position, slug) WHERE archived_at IS NULL;

CREATE TABLE board_threads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id uuid NOT NULL REFERENCES boards(id) ON DELETE RESTRICT,
    slug text NOT NULL,
    subject text NOT NULL,
    author_id uuid REFERENCES streamers(id) ON DELETE RESTRICT,
    poster_hash bytea NOT NULL,
    bump_limit integer NOT NULL,
    auto_archive boolean NOT NULL,
    bumped_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    reply_count integer NOT NULL DEFAULT 0,
    bump_count integer NOT NULL DEFAULT 0,
    image_count integer NOT NULL DEFAULT 0,
    last_public_id bigint NOT NULL DEFAULT 0,
    op_excerpt text NOT NULL DEFAULT '',
    thumb_image_id uuid,
    sticky boolean NOT NULL DEFAULT false,
    sunk boolean NOT NULL DEFAULT false,
    sunk_at timestamptz,
    locked_at timestamptz,
    archived_at timestamptz,
    archive_reason text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (board_id, slug),
    CONSTRAINT board_threads_archive_ok CHECK (
        (archived_at IS NULL AND archive_reason IS NULL) OR (archived_at IS NOT NULL AND archive_reason IN ('cap', 'end', 'admin'))
    )
);
CREATE INDEX board_threads_catalogue_idx ON board_threads (board_id, sticky DESC, sunk ASC, bumped_at DESC, id DESC) WHERE archived_at IS NULL;
CREATE INDEX board_threads_archive_idx ON board_threads (board_id, archived_at DESC, id DESC) WHERE archived_at IS NOT NULL;
CREATE INDEX board_threads_prune_idx ON board_threads (board_id, bumped_at ASC, id ASC) WHERE archived_at IS NULL AND NOT sticky;
CREATE INDEX board_threads_author_idx ON board_threads (author_id, created_at DESC) WHERE author_id IS NOT NULL;

CREATE TABLE board_anons (
    thread_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE RESTRICT,
    poster_hash bytea NOT NULL,
    anon text NOT NULL,
    PRIMARY KEY (thread_id, poster_hash),
    UNIQUE (thread_id, anon)
);

CREATE TABLE board_posts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    public_id bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
    thread_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE RESTRICT,
    author_id uuid REFERENCES streamers(id) ON DELETE RESTRICT,
    poster_hash bytea NOT NULL,
    anon text NOT NULL,
    is_op boolean NOT NULL DEFAULT false,
    body text NOT NULL DEFAULT '',
    as_account boolean NOT NULL DEFAULT false,
    image_id uuid,
    audio_id uuid,
    reply_to bigint REFERENCES board_posts (public_id) ON DELETE SET NULL,
    net_hash text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT board_posts_op_image CHECK (NOT is_op OR image_id IS NOT NULL),
    CONSTRAINT board_posts_anon_fkey FOREIGN KEY (thread_id, poster_hash) REFERENCES board_anons (thread_id, poster_hash) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX board_posts_one_op ON board_posts (thread_id) WHERE is_op;
CREATE UNIQUE INDEX board_posts_one_image ON board_posts (image_id) WHERE image_id IS NOT NULL;
CREATE INDEX board_posts_thread_idx ON board_posts (thread_id, public_id);
CREATE INDEX board_posts_poster_idx ON board_posts (poster_hash, public_id DESC);
CREATE INDEX board_posts_net_idx ON board_posts (net_hash) WHERE net_hash IS NOT NULL;
CREATE INDEX board_posts_reply_idx ON board_posts (reply_to) WHERE reply_to IS NOT NULL;
ALTER SEQUENCE board_posts_public_id_seq CACHE 32;

ALTER TABLE chat_images DROP CONSTRAINT IF EXISTS chat_images_intended_kind_check;
ALTER TABLE chat_images ADD CONSTRAINT chat_images_intended_kind_check CHECK (intended_kind IS NULL OR intended_kind IN ('dm', 'stream', 'group', 'board'));
ALTER TABLE chat_images
    ADD COLUMN claim_poster_hash bytea,
    ADD COLUMN claim_net_hash text,
    ADD COLUMN claim_expires_at timestamptz,
    ADD CONSTRAINT chat_images_board_claim_check CHECK ((claim_poster_hash IS NULL) = (claim_expires_at IS NULL));
CREATE INDEX chat_images_claim_expiry_idx ON chat_images (claim_expires_at) WHERE posted_at IS NULL AND claim_expires_at IS NOT NULL;
ALTER TABLE board_posts
    ADD CONSTRAINT board_posts_image_fkey FOREIGN KEY (image_id) REFERENCES chat_images(id) ON DELETE RESTRICT;
ALTER TABLE board_posts
    ADD CONSTRAINT board_posts_audio_fkey FOREIGN KEY (audio_id) REFERENCES chat_audio(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX board_posts_one_audio ON board_posts (audio_id) WHERE audio_id IS NOT NULL;

CREATE TABLE board_post_images (
    post_id uuid NOT NULL REFERENCES board_posts(id) ON DELETE RESTRICT,
    image_id uuid NOT NULL REFERENCES chat_images(id) ON DELETE RESTRICT,
    position smallint NOT NULL,
    PRIMARY KEY (post_id, position),
    UNIQUE (image_id),
    CHECK (position >= 0 AND position < 10)
);

ALTER TABLE chat_audio DROP CONSTRAINT IF EXISTS chat_audio_intended_kind_check;
ALTER TABLE chat_audio ADD CONSTRAINT chat_audio_intended_kind_check CHECK (intended_kind IS NULL OR intended_kind IN ('dm', 'stream', 'group', 'board'));
ALTER TABLE chat_audio
    ADD COLUMN claim_poster_hash bytea,
    ADD COLUMN claim_net_hash text,
    ADD COLUMN claim_expires_at timestamptz,
    ADD CONSTRAINT chat_audio_board_claim_check CHECK ((claim_poster_hash IS NULL) = (claim_expires_at IS NULL));
CREATE INDEX chat_audio_claim_expiry_idx ON chat_audio (claim_expires_at) WHERE posted_at IS NULL AND claim_expires_at IS NOT NULL;

CREATE TABLE board_post_removals (
    public_id bigint PRIMARY KEY,
    thread_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE RESTRICT,
    image_id uuid,
    audio_id uuid,
    actor text NOT NULL,
    removed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE board_continuations (
    from_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE RESTRICT,
    to_id uuid NOT NULL UNIQUE REFERENCES board_threads(id) ON DELETE RESTRICT,
    PRIMARY KEY (from_id, to_id),
    CHECK (from_id <> to_id)
);
CREATE INDEX board_continuations_to_idx ON board_continuations (to_id);

CREATE TABLE board_watches (
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE RESTRICT,
    thread_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE RESTRICT,
    seen_public_id bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, thread_id)
);
CREATE INDEX board_watches_user_idx ON board_watches (user_id, created_at DESC);

CREATE TABLE board_filter_words (
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE RESTRICT,
    word text NOT NULL,
    PRIMARY KEY (user_id, word),
    CHECK (char_length(word) BETWEEN 1 AND 32)
);

CREATE TABLE board_filter_hides (
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE RESTRICT,
    thread_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE RESTRICT,
    PRIMARY KEY (user_id, thread_id)
);

CREATE TABLE board_filter_boards (
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE RESTRICT,
    board_id uuid NOT NULL REFERENCES boards(id) ON DELETE RESTRICT,
    PRIMARY KEY (user_id, board_id)
);

CREATE TABLE board_bans (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid REFERENCES streamers(id) ON DELETE RESTRICT,
    poster_hash bytea,
    net_hash text,
    reason text NOT NULL DEFAULT '',
    expires_at timestamptz,
    lifted_at timestamptz,
    actor text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT board_bans_target CHECK (user_id IS NOT NULL OR poster_hash IS NOT NULL OR net_hash IS NOT NULL)
);
CREATE INDEX board_bans_user_idx ON board_bans (user_id) WHERE lifted_at IS NULL AND user_id IS NOT NULL;
CREATE INDEX board_bans_poster_idx ON board_bans (poster_hash) WHERE lifted_at IS NULL AND poster_hash IS NOT NULL;
CREATE INDEX board_bans_net_idx ON board_bans (net_hash) WHERE lifted_at IS NULL AND net_hash IS NOT NULL;

CREATE TABLE board_anon_requests (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE RESTRICT,
    to_public_id bigint NOT NULL,
    from_hash bytea NOT NULL,
    to_hash bytea NOT NULL,
    from_user uuid REFERENCES streamers(id) ON DELETE RESTRICT,
    to_user uuid REFERENCES streamers(id) ON DELETE RESTRICT,
    status text NOT NULL DEFAULT 'pending',
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT board_anon_requests_status CHECK (status IN ('pending', 'accepted', 'declined')),
    CONSTRAINT board_anon_requests_distinct CHECK (from_hash <> to_hash)
);
CREATE UNIQUE INDEX board_anon_requests_open_idx ON board_anon_requests (to_public_id, from_hash) WHERE status = 'pending';
CREATE INDEX board_anon_requests_inbox_idx ON board_anon_requests (to_hash, created_at DESC) WHERE status = 'pending';
CREATE INDEX board_anon_requests_user_idx ON board_anon_requests (to_user, created_at DESC) WHERE to_user IS NOT NULL AND status = 'pending';

CREATE TABLE board_anon_chats (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL UNIQUE REFERENCES board_anon_requests(id) ON DELETE RESTRICT,
    closed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE board_anon_members (
    chat_id uuid NOT NULL REFERENCES board_anon_chats(id) ON DELETE RESTRICT,
    poster_hash bytea NOT NULL,
    user_id uuid REFERENCES streamers(id) ON DELETE RESTRICT,
    reveal_at timestamptz,
    PRIMARY KEY (chat_id, poster_hash)
);

CREATE TABLE board_anon_messages (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    chat_id uuid NOT NULL REFERENCES board_anon_chats(id) ON DELETE RESTRICT,
    poster_hash bytea NOT NULL,
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_anon_messages_chat_idx ON board_anon_messages (chat_id, id);

CREATE TABLE site_news (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    title text NOT NULL,
    body text NOT NULL DEFAULT '',
    href text,
    published_at timestamptz,
    actor text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX site_news_live_idx ON site_news (published_at DESC) WHERE published_at IS NOT NULL;

CREATE TABLE diary_entries (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE RESTRICT,
    body text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX diary_entries_user_idx ON diary_entries (user_id, created_at DESC);

CREATE FUNCTION board_live_count() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.archived_at IS NULL THEN
        UPDATE boards SET live_count = live_count + 1 WHERE id = NEW.board_id;
    ELSIF TG_OP = 'UPDATE' AND OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN
        UPDATE boards SET live_count = GREATEST(live_count - 1, 0) WHERE id = NEW.board_id;
    ELSIF TG_OP = 'UPDATE' AND OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL THEN
        UPDATE boards SET live_count = live_count + 1 WHERE id = NEW.board_id;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER board_threads_live_count
AFTER INSERT OR UPDATE OF archived_at ON board_threads
FOR EACH ROW EXECUTE FUNCTION board_live_count();

INSERT INTO boards (slug, name, description, belong, dont, note, hue, slot_cap, bump_limit, post_max, images, strict_sfw, auto_archive, site_mods_only, position)
VALUES
    ('meta', 'meta', $b$talk about the site itself. ideas, bugs, feedback, questions for the admin.$b$, $b$feature requests, bug reports with steps, feedback on boards and groups, rule questions$b$, $b$drama about other users, ban appeals for other people, off-topic chat$b$, $b$billy and site admins are the only mods. threads sink and are not auto-archived.$b$, 217, 300, 1000, 4000, true, false, false, true, 1),
    ('random', 'random', $b$anything sfw that doesn't fit another board.$b$, $b$shitposting, random thoughts, life stuff, memes$b$, $b$nsfw, gore, raids on other sites, anything that belongs on a topic board$b$, '', 28, 150, 500, 2000, true, false, true, false, 2),
    ('tech', 'tech', $b$computers, linux, programming, gadgets, self-hosting.$b$, $b$setups, help threads, distro and language generals, hardware buying advice$b$, $b$consumer tech support for phones you could google, crypto shilling, game tech goes to /games/$b$, '', 142, 150, 400, 2000, true, false, true, false, 3),
    ('games', 'games', $b$video games, tabletop and card games.$b$, $b$per-game generals, looking-for-group posts, news, clips as images$b$, $b$piracy links, cheats for sale, console war bait threads$b$, '', 270, 150, 400, 2000, true, false, true, false, 4),
    ('auto', 'auto', $b$cars, bikes, trucks, builds and wrenching.$b$, $b$project builds, buying advice, maintenance help, spotted-in-the-wild pics$b$, $b$street racing or stunt videos on public roads, plate pics that identify people$b$, '', 45, 120, 400, 2000, true, false, true, false, 5),
    ('anime', 'anime', $b$anime, manga, light novels.$b$, $b$seasonal generals, recs, discussion with spoilers marked$b$, $b$lewd fanart, unmarked spoilers in titles, piracy links$b$, '', 330, 150, 400, 2000, true, false, true, false, 6),
    ('music', 'music', $b$listening to, making and sharing music.$b$, $b$recs, album threads, production help, gear, sharing your own tracks$b$, $b$self-promo spam threads, one share thread per general, piracy links$b$, '', 200, 120, 300, 2000, true, false, true, false, 7),
    ('soc', 'socials', $b$meeting people and hanging out. sfw selfies, hangout threads, finding people to talk to.$b$, $b$intro threads, who wants to hang, sfw selfies and outfit pics, rate-my-room, invites to groups$b$, $b$nsfw or suggestive pics, asking strangers for face pics, ages, real names, locations, schools or socials, hookup posts$b$, $b$no cams. strictest image policy. posting someone else's photo or info is removed.$b$, 152, 100, 300, 1500, true, true, true, false, 8)
ON CONFLICT (slug) DO NOTHING;
