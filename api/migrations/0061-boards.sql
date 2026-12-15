CREATE TABLE boards (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    name text NOT NULL,
    description text NOT NULL DEFAULT '',
    belong text NOT NULL DEFAULT '',
    dont text NOT NULL DEFAULT '',
    note text NOT NULL DEFAULT '',
    slot_cap integer NOT NULL,
    bump_limit integer NOT NULL,
    post_max integer NOT NULL,
    images boolean NOT NULL DEFAULT true,
    strict_sfw boolean NOT NULL DEFAULT false,
    auto_archive boolean NOT NULL DEFAULT true,
    site_mods_only boolean NOT NULL DEFAULT false,
    owner_id uuid REFERENCES streamers(id) ON DELETE SET NULL,
    position integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE board_threads (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    slug text NOT NULL,
    subject text NOT NULL,
    author_id uuid NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    bumped_at timestamptz NOT NULL DEFAULT now(),
    reply_count integer NOT NULL DEFAULT 0,
    bump_count integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (board_id, slug)
);
CREATE INDEX board_threads_live_idx ON board_threads (board_id, bumped_at DESC);

CREATE TABLE board_posts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE CASCADE,
    author_id uuid NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    anon text NOT NULL,
    no integer NOT NULL,
    body text NOT NULL,
    image_id uuid REFERENCES chat_images(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (thread_id, no)
);
CREATE INDEX board_posts_thread_idx ON board_posts (thread_id, no);
CREATE INDEX board_posts_recent_idx ON board_posts (created_at DESC);

CREATE TABLE board_anons (
    thread_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
    anon text NOT NULL,
    PRIMARY KEY (thread_id, user_id),
    UNIQUE (thread_id, anon)
);

CREATE TABLE board_archive (
    thread_id uuid PRIMARY KEY REFERENCES board_threads(id) ON DELETE CASCADE,
    board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    bumped_at timestamptz NOT NULL,
    reason text NOT NULL,
    archived_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_archive_board_idx ON board_archive (board_id, archived_at DESC);

CREATE TABLE board_continuations (
    from_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE CASCADE,
    to_id uuid NOT NULL REFERENCES board_threads(id) ON DELETE CASCADE,
    PRIMARY KEY (from_id, to_id),
    CHECK (from_id <> to_id)
);
CREATE INDEX board_continuations_to_idx ON board_continuations (to_id);

INSERT INTO boards (slug, name, description, belong, dont, note, slot_cap, bump_limit, post_max, images, strict_sfw, auto_archive, site_mods_only, position)
VALUES
    ('meta', 'meta', $b$talk about the site itself. ideas, bugs, feedback, questions for the admin.$b$, $b$feature requests, bug reports with steps, feedback on boards and groups, rule questions$b$, $b$drama about other users, ban appeals for other people, off-topic chat$b$, $b$billy and site admins are the only mods. threads sink and are not auto-archived.$b$, 300, 1000, 4000, true, false, false, true, 1),
    ('random', 'random', $b$anything sfw that doesn't fit another board.$b$, $b$shitposting, random thoughts, life stuff, memes$b$, $b$nsfw, gore, raids on other sites, anything that belongs on a topic board$b$, '', 150, 500, 2000, true, false, true, false, 2),
    ('tech', 'tech', $b$computers, linux, programming, gadgets, self-hosting.$b$, $b$setups, help threads, distro and language generals, hardware buying advice$b$, $b$consumer tech support for phones you could google, crypto shilling, game tech goes to /games/$b$, '', 150, 400, 2000, true, false, true, false, 3),
    ('games', 'games', $b$video games, tabletop and card games.$b$, $b$per-game generals, looking-for-group posts, news, clips as images$b$, $b$piracy links, cheats for sale, console war bait threads$b$, '', 150, 400, 2000, true, false, true, false, 4),
    ('auto', 'auto', $b$cars, bikes, trucks, builds and wrenching.$b$, $b$project builds, buying advice, maintenance help, spotted-in-the-wild pics$b$, $b$street racing or stunt videos on public roads, plate pics that identify people$b$, '', 120, 400, 2000, true, false, true, false, 5),
    ('anime', 'anime', $b$anime, manga, light novels.$b$, $b$seasonal generals, recs, discussion with spoilers marked$b$, $b$lewd fanart, unmarked spoilers in titles, piracy links$b$, '', 150, 400, 2000, true, false, true, false, 6),
    ('music', 'music', $b$listening to, making and sharing music.$b$, $b$recs, album threads, production help, gear, sharing your own tracks$b$, $b$self-promo spam threads, one share thread per general, piracy links$b$, '', 120, 300, 2000, true, false, true, false, 7),
    ('soc', 'socials', $b$meeting people and hanging out. sfw selfies, hangout threads, finding people to talk to.$b$, $b$intro threads, who wants to hang, sfw selfies and outfit pics, rate-my-room, invites to groups$b$, $b$nsfw or suggestive pics, asking strangers for face pics, ages, real names, locations, schools or socials, hookup posts$b$, $b$no cams. strictest image policy. posting someone else's photo or info is removed.$b$, 100, 300, 1500, true, true, true, false, 8)
ON CONFLICT (slug) DO NOTHING;
