CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;

CREATE FUNCTION public.board_thread_count() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'INSERT' AND NEW.archived_at IS NULL THEN
        UPDATE boards SET thread_count = thread_count + 1 WHERE id = NEW.board_id;
    ELSIF TG_OP = 'UPDATE' AND OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL THEN
        UPDATE boards SET thread_count = GREATEST(thread_count - 1, 0) WHERE id = NEW.board_id;
    ELSIF TG_OP = 'UPDATE' AND OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL THEN
        UPDATE boards SET thread_count = thread_count + 1 WHERE id = NEW.board_id;
    ELSIF TG_OP = 'DELETE' AND OLD.archived_at IS NULL THEN
        UPDATE boards SET thread_count = GREATEST(thread_count - 1, 0) WHERE id = OLD.board_id;
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END
$$;

CREATE FUNCTION public.fleet_audit_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'fleet_audit is append-only';
END
$$;

CREATE FUNCTION public.shield_blob_gone() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    INSERT INTO shield_blobs_gone (id) VALUES (OLD.id) ON CONFLICT (id) DO NOTHING;
    RETURN OLD;
END
$$;

CREATE TABLE public.about_files (
    name text NOT NULL,
    id bigint NOT NULL,
    kind text NOT NULL,
    mime text NOT NULL,
    bytes integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.account_nets (
    user_id uuid NOT NULL,
    net_hash text NOT NULL,
    first_seen timestamp with time zone DEFAULT now() NOT NULL,
    last_seen timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.admin_accounts (
    id uuid NOT NULL,
    username text NOT NULL,
    password_hash text NOT NULL,
    generation integer DEFAULT 0 NOT NULL,
    user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by text NOT NULL,
    password_set_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by text,
    last_login_at timestamp with time zone,
    admin_level text DEFAULT 'view'::text NOT NULL,
    stats_level text DEFAULT 'view'::text NOT NULL,
    CONSTRAINT admin_accounts_admin_level_check CHECK ((admin_level = ANY (ARRAY['none'::text, 'view'::text, 'edit'::text]))),
    CONSTRAINT admin_accounts_check CHECK (((revoked_at IS NULL) = (revoked_by IS NULL))),
    CONSTRAINT admin_accounts_stats_level_check CHECK ((stats_level = ANY (ARRAY['none'::text, 'view'::text, 'edit'::text]))),
    CONSTRAINT admin_accounts_username_check CHECK ((username ~ '^[a-z0-9_-]{2,32}$'::text))
);

CREATE TABLE public.admin_pins (
    name text NOT NULL,
    user_id uuid NOT NULL,
    pinned_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.bans (
    group_name text NOT NULL,
    user_id uuid NOT NULL,
    by_id uuid,
    reason text DEFAULT ''::text NOT NULL,
    banned_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.board_anon_chats (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.board_anon_members (
    chat_id uuid NOT NULL,
    poster_hash bytea NOT NULL,
    user_id uuid,
    reveal_at timestamp with time zone
);

CREATE TABLE public.board_anon_messages (
    id bigint NOT NULL,
    chat_id uuid NOT NULL,
    poster_hash bytea NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE public.board_anon_messages ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.board_anon_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.board_anon_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    thread_id uuid NOT NULL,
    to_public_id bigint NOT NULL,
    from_hash bytea NOT NULL,
    to_hash bytea NOT NULL,
    from_user uuid,
    to_user uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT board_anon_requests_distinct CHECK ((from_hash <> to_hash)),
    CONSTRAINT board_anon_requests_status CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text])))
);

CREATE TABLE public.board_anons (
    thread_id uuid NOT NULL,
    poster_hash bytea NOT NULL,
    anon text NOT NULL
);

CREATE TABLE public.board_bans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    poster_hash bytea,
    net_hash text,
    reason text DEFAULT ''::text NOT NULL,
    expires_at timestamp with time zone,
    lifted_at timestamp with time zone,
    actor text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT board_bans_target CHECK (((user_id IS NOT NULL) OR (poster_hash IS NOT NULL) OR (net_hash IS NOT NULL)))
);

CREATE TABLE public.board_continuations (
    from_id uuid NOT NULL,
    to_id uuid NOT NULL,
    CONSTRAINT board_continuations_check CHECK ((from_id <> to_id))
);

CREATE TABLE public.board_filter_boards (
    user_id uuid NOT NULL,
    board_id uuid NOT NULL
);

CREATE TABLE public.board_filter_hides (
    user_id uuid NOT NULL,
    thread_id uuid NOT NULL
);

CREATE TABLE public.board_filter_words (
    user_id uuid NOT NULL,
    word text NOT NULL,
    CONSTRAINT board_filter_words_word_check CHECK (((char_length(word) >= 1) AND (char_length(word) <= 32)))
);

CREATE TABLE public.board_post_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    mime text NOT NULL,
    name text NOT NULL,
    bytes integer NOT NULL,
    sha256 text,
    s3_key text,
    video_id uuid,
    poster uuid,
    width integer,
    height integer,
    pages integer,
    duration_ms integer,
    created_by uuid,
    uploader_ip text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    posted_at timestamp with time zone,
    claim_poster_hash bytea,
    claim_net_hash text,
    claim_expires_at timestamp with time zone,
    post_id uuid,
    CONSTRAINT board_post_files_board_claim_check CHECK (((claim_poster_hash IS NULL) = (claim_expires_at IS NULL))),
    CONSTRAINT board_post_files_bytes_check CHECK ((bytes > 0)),
    CONSTRAINT board_post_files_kind_check CHECK ((kind = ANY (ARRAY['pdf'::text, 'text'::text, 'video'::text]))),
    CONSTRAINT board_post_files_sizes_check CHECK ((((width IS NULL) OR (width > 0)) AND ((height IS NULL) OR (height > 0)) AND ((pages IS NULL) OR (pages > 0)) AND ((duration_ms IS NULL) OR (duration_ms > 0)))),
    CONSTRAINT board_post_files_video_check CHECK ((((kind = 'video'::text) = (video_id IS NOT NULL)) AND ((kind = 'video'::text) <> (s3_key IS NOT NULL))))
);

CREATE TABLE public.board_post_images (
    post_id uuid NOT NULL,
    image_id uuid NOT NULL,
    "position" smallint NOT NULL,
    CONSTRAINT board_post_images_position_check CHECK ((("position" >= 0) AND ("position" < 10)))
);

CREATE TABLE public.board_post_removals (
    public_id bigint NOT NULL,
    thread_id uuid NOT NULL,
    image_id uuid,
    audio_id uuid,
    actor text NOT NULL,
    removed_at timestamp with time zone DEFAULT now() NOT NULL,
    file_id uuid
);

CREATE TABLE public.board_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    public_id bigint NOT NULL,
    thread_id uuid NOT NULL,
    author_id uuid,
    poster_hash bytea NOT NULL,
    anon text NOT NULL,
    is_op boolean DEFAULT false NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    as_account boolean DEFAULT false NOT NULL,
    image_id uuid,
    audio_id uuid,
    reply_to bigint,
    net_hash text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT board_posts_op_image CHECK (((NOT is_op) OR (image_id IS NOT NULL)))
);

ALTER TABLE public.board_posts ALTER COLUMN public_id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.board_posts_public_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 32
);

CREATE TABLE public.board_threads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    board_id uuid NOT NULL,
    slug text NOT NULL,
    subject text NOT NULL,
    author_id uuid,
    poster_hash bytea NOT NULL,
    bump_limit integer NOT NULL,
    auto_archive boolean NOT NULL,
    bumped_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    reply_count integer DEFAULT 0 NOT NULL,
    bump_count integer DEFAULT 0 NOT NULL,
    image_count integer DEFAULT 0 NOT NULL,
    last_public_id bigint DEFAULT 0 NOT NULL,
    op_excerpt text DEFAULT ''::text NOT NULL,
    thumb_image_id uuid,
    sticky boolean DEFAULT false NOT NULL,
    sunk boolean DEFAULT false NOT NULL,
    sunk_at timestamp with time zone,
    locked_at timestamp with time zone,
    archived_at timestamp with time zone,
    archive_reason text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT board_threads_archive_ok CHECK ((((archived_at IS NULL) AND (archive_reason IS NULL)) OR ((archived_at IS NOT NULL) AND (archive_reason = ANY (ARRAY['cap'::text, 'end'::text, 'admin'::text])))))
);

CREATE TABLE public.board_watches (
    user_id uuid NOT NULL,
    thread_id uuid NOT NULL,
    seen_public_id bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.boards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    belong text DEFAULT ''::text NOT NULL,
    dont text DEFAULT ''::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    hue smallint NOT NULL,
    slot_cap integer NOT NULL,
    bump_limit integer NOT NULL,
    post_max integer NOT NULL,
    images boolean DEFAULT true NOT NULL,
    strict_sfw boolean DEFAULT false NOT NULL,
    auto_archive boolean DEFAULT true NOT NULL,
    site_mods_only boolean DEFAULT false NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    thread_count integer DEFAULT 0 NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT boards_caps_ok CHECK (((slot_cap > 0) AND (bump_limit > 0) AND (post_max > 0) AND (post_max <= 8000))),
    CONSTRAINT boards_hue_ok CHECK (((hue >= 0) AND (hue <= 359))),
    CONSTRAINT boards_images_on CHECK (images),
    CONSTRAINT boards_slug_ok CHECK ((slug ~ '^[a-z0-9]{1,32}$'::text))
);

CREATE TABLE public.channel_mutes (
    user_id uuid NOT NULL,
    server text NOT NULL,
    channel text NOT NULL,
    muted_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.channel_pins (
    server text NOT NULL,
    channel text NOT NULL,
    message_id text NOT NULL,
    line jsonb NOT NULL,
    speaker_id uuid,
    pinned_by uuid,
    pinned_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.channel_roles (
    server text NOT NULL,
    channel text NOT NULL,
    role_id uuid NOT NULL
);

CREATE TABLE public.channels (
    server text NOT NULL,
    name text NOT NULL,
    about text DEFAULT ''::text NOT NULL,
    created_by_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    cooldown integer DEFAULT 0 NOT NULL,
    kind text DEFAULT 'text'::text NOT NULL,
    user_limit integer DEFAULT 0 NOT NULL,
    home boolean DEFAULT false NOT NULL,
    uid uuid DEFAULT gen_random_uuid() NOT NULL,
    CONSTRAINT channels_kind_check CHECK ((kind = ANY (ARRAY['text'::text, 'voice'::text])))
);

CREATE TABLE public.chat_audio (
    id uuid NOT NULL,
    mime text NOT NULL,
    bytes integer NOT NULL,
    duration_ms integer NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sha256 text,
    uploader_ip text,
    posted_kind text,
    posted_channel text,
    posted_group text,
    posted_dm_a uuid,
    posted_dm_b uuid,
    posted_at timestamp with time zone,
    peaks smallint[],
    intended_kind text,
    claim_poster_hash bytea,
    claim_net_hash text,
    claim_expires_at timestamp with time zone,
    CONSTRAINT chat_audio_board_claim_check CHECK (((claim_poster_hash IS NULL) = (claim_expires_at IS NULL))),
    CONSTRAINT chat_audio_intended_kind_check CHECK (((intended_kind IS NULL) OR (intended_kind = ANY (ARRAY['dm'::text, 'public'::text, 'group'::text, 'board'::text])))),
    CONSTRAINT chat_audio_posted_kind_check CHECK ((posted_kind = ANY (ARRAY['public'::text, 'group'::text, 'dm'::text])))
);

CREATE TABLE public.chat_embeds (
    channel text NOT NULL,
    line_id text NOT NULL,
    embed jsonb,
    hidden boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.chat_images (
    id uuid NOT NULL,
    mime text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sha256 text,
    uploader_ip text,
    posted_kind text,
    posted_channel text,
    posted_group text,
    posted_dm_a uuid,
    posted_dm_b uuid,
    posted_at timestamp with time zone,
    nsfw boolean DEFAULT false NOT NULL,
    graphic boolean DEFAULT false NOT NULL,
    moderated boolean DEFAULT false NOT NULL,
    width integer,
    height integer,
    intended_kind text,
    claim_poster_hash bytea,
    claim_net_hash text,
    claim_expires_at timestamp with time zone,
    CONSTRAINT chat_images_board_claim_check CHECK (((claim_poster_hash IS NULL) = (claim_expires_at IS NULL))),
    CONSTRAINT chat_images_height_check CHECK (((height IS NULL) OR (height > 0))),
    CONSTRAINT chat_images_intended_kind_check CHECK (((intended_kind IS NULL) OR (intended_kind = ANY (ARRAY['dm'::text, 'public'::text, 'group'::text, 'board'::text])))),
    CONSTRAINT chat_images_posted_kind_check CHECK ((posted_kind = ANY (ARRAY['public'::text, 'group'::text, 'dm'::text]))),
    CONSTRAINT chat_images_width_check CHECK (((width IS NULL) OR (width > 0)))
);

CREATE TABLE public.chat_lines (
    channel text NOT NULL,
    id text NOT NULL,
    at timestamp with time zone NOT NULL,
    seq bigint NOT NULL,
    speaker text NOT NULL,
    user_id uuid,
    text text NOT NULL,
    verified boolean NOT NULL,
    badges jsonb DEFAULT '[]'::jsonb NOT NULL,
    search tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, text)) STORED,
    image text,
    has_link boolean GENERATED ALWAYS AS ((text ~* '(^|[^[:alnum:]])(https?://|www\.)[^[:space:]]'::text)) STORED,
    reply jsonb,
    video text,
    mentions text[] DEFAULT '{}'::text[] NOT NULL,
    audio text
);

CREATE TABLE public.chat_reactions (
    channel text NOT NULL,
    line_id text NOT NULL,
    emoji text NOT NULL,
    user_id uuid NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.chat_videos (
    id uuid NOT NULL,
    mime text NOT NULL,
    bytes integer NOT NULL,
    duration_ms integer NOT NULL,
    poster uuid,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sha256 text,
    uploader_ip text,
    posted_kind text,
    posted_channel text,
    posted_group text,
    posted_dm_a uuid,
    posted_dm_b uuid,
    posted_at timestamp with time zone,
    width integer DEFAULT 0 NOT NULL,
    height integer DEFAULT 0 NOT NULL,
    intended_kind text,
    claim_poster_hash bytea,
    claim_net_hash text,
    claim_expires_at timestamp with time zone,
    CONSTRAINT chat_videos_board_claim_check CHECK (((claim_poster_hash IS NULL) = (claim_expires_at IS NULL))),
    CONSTRAINT chat_videos_intended_kind_check CHECK (((intended_kind IS NULL) OR (intended_kind = ANY (ARRAY['dm'::text, 'public'::text, 'group'::text, 'board'::text])))),
    CONSTRAINT chat_videos_posted_kind_check CHECK ((posted_kind = ANY (ARRAY['public'::text, 'group'::text, 'dm'::text])))
);

CREATE TABLE public.client_build_events (
    hour timestamp with time zone NOT NULL,
    build text NOT NULL,
    kind text NOT NULL,
    n bigint DEFAULT 0 NOT NULL
);

CREATE TABLE public.deploys (
    id bigint NOT NULL,
    release text NOT NULL,
    commit text DEFAULT ''::text NOT NULL,
    deployed_at timestamp with time zone DEFAULT now() NOT NULL,
    subject text DEFAULT ''::text NOT NULL,
    deployed_by text DEFAULT ''::text NOT NULL,
    build text DEFAULT ''::text NOT NULL
);

CREATE SEQUENCE public.deploys_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.deploys_id_seq OWNED BY public.deploys.id;

CREATE TABLE public.diary_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.dm_reactions (
    dm_id bigint NOT NULL,
    emoji text NOT NULL,
    user_id uuid NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.dm_reads (
    reader_id uuid NOT NULL,
    peer_id uuid NOT NULL,
    last_read_id bigint NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.dm_shield (
    a uuid NOT NULL,
    b uuid NOT NULL,
    enabled boolean NOT NULL,
    changed_by uuid,
    control_id bigint,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dm_shield_check CHECK ((a < b))
);

CREATE TABLE public.dm_shield_requests (
    a uuid NOT NULL,
    b uuid NOT NULL,
    requested_by uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dm_shield_requests_check CHECK ((a < b)),
    CONSTRAINT dm_shield_requests_check1 CHECK (((requested_by = a) OR (requested_by = b)))
);

CREATE TABLE public.dms (
    id bigint NOT NULL,
    from_id uuid NOT NULL,
    to_id uuid NOT NULL,
    text text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    image text,
    reply_to bigint,
    video text,
    mentions text[] DEFAULT '{}'::text[] NOT NULL,
    audio text,
    call jsonb,
    embed jsonb,
    embed_hidden boolean DEFAULT false NOT NULL,
    mascot text,
    sealed jsonb,
    sealed_v smallint,
    sealed_mid bytea,
    notice text,
    CONSTRAINT dms_check CHECK ((from_id <> to_id)),
    CONSTRAINT dms_notice_check CHECK ((notice = ANY (ARRAY['shield_on'::text, 'shield_off'::text, 'shield_nudge'::text]))),
    CONSTRAINT dms_sealed_shape CHECK ((((sealed IS NULL) AND (sealed_v IS NULL) AND (sealed_mid IS NULL)) OR ((sealed IS NOT NULL) AND (sealed_v IS NOT NULL) AND (length(sealed_mid) = 16) AND (text = ''::text) AND (image IS NULL) AND (video IS NULL) AND (audio IS NULL) AND (reply_to IS NULL) AND (mentions = '{}'::text[]) AND (embed IS NULL) AND (call IS NULL) AND (mascot IS NULL))))
);

CREATE SEQUENCE public.dms_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.dms_id_seq OWNED BY public.dms.id;

CREATE TABLE public.fleet_audit (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    session uuid,
    kind text NOT NULL,
    who text NOT NULL,
    address text DEFAULT ''::text NOT NULL,
    machine text DEFAULT ''::text NOT NULL,
    container text DEFAULT ''::text NOT NULL,
    detail text DEFAULT ''::text NOT NULL,
    data bytea,
    CONSTRAINT fleet_audit_kind_check CHECK ((kind = ANY (ARRAY['login'::text, 'login-failed'::text, 'logout'::text, 'action'::text, 'shell-start'::text, 'input'::text, 'resize'::text, 'shell-end'::text])))
);

CREATE SEQUENCE public.fleet_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.fleet_audit_id_seq OWNED BY public.fleet_audit.id;

CREATE TABLE public.follows (
    follower_id uuid NOT NULL,
    followed_id uuid NOT NULL,
    followed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT follows_check CHECK ((follower_id <> followed_id))
);

CREATE TABLE public.group_automod (
    group_name text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    warns_before_timeout integer DEFAULT 3 NOT NULL,
    window_minutes integer DEFAULT 10 NOT NULL,
    timeout_seconds integer DEFAULT 600 NOT NULL,
    warns_before_ban integer DEFAULT 0 NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    mode text DEFAULT 'censor'::text NOT NULL,
    CONSTRAINT group_automod_mode_check CHECK ((mode = ANY (ARRAY['censor'::text, 'block'::text])))
);

CREATE TABLE public.group_automod_warns (
    group_name text NOT NULL,
    user_id uuid NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    word text DEFAULT ''::text NOT NULL
);

CREATE TABLE public.group_banned_words (
    group_name text NOT NULL,
    word text NOT NULL,
    normalized text NOT NULL,
    whole_word boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.group_emotes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    group_name text NOT NULL,
    name text NOT NULL,
    key text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sha256 text,
    uploader_ip text
);

CREATE TABLE public.group_epochs (
    group_name text NOT NULL,
    epoch integer NOT NULL,
    created_by uuid,
    creator_kid bytea NOT NULL,
    commit bytea NOT NULL,
    prev bytea,
    members_hash bytea NOT NULL,
    reason text NOT NULL,
    sig bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT group_epochs_check CHECK (((epoch = 1) = (prev IS NULL))),
    CONSTRAINT group_epochs_commit_check CHECK ((length(commit) = 32)),
    CONSTRAINT group_epochs_creator_kid_check CHECK ((length(creator_kid) = 16)),
    CONSTRAINT group_epochs_epoch_check CHECK ((epoch >= 1)),
    CONSTRAINT group_epochs_members_hash_check CHECK ((length(members_hash) = 32)),
    CONSTRAINT group_epochs_prev_check CHECK (((prev IS NULL) OR (length(prev) = 40))),
    CONSTRAINT group_epochs_reason_check CHECK ((reason = ANY (ARRAY['create'::text, 'remove'::text, 'leave'::text, 'ban'::text, 'manual'::text, 'keys-reset'::text]))),
    CONSTRAINT group_epochs_sig_check CHECK ((length(sig) = 64))
);

CREATE TABLE public.group_invites (
    code text NOT NULL,
    group_name text NOT NULL,
    created_by uuid,
    max_uses integer,
    uses integer DEFAULT 0 NOT NULL,
    auto_approve boolean DEFAULT true NOT NULL,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT group_invites_code_check CHECK ((code ~ '^[A-Za-z0-9_-]{22}$'::text)),
    CONSTRAINT group_invites_max_uses_check CHECK (((max_uses IS NULL) OR ((max_uses >= 1) AND (max_uses <= 1000))))
);

CREATE TABLE public.group_ip_bans (
    id bigint NOT NULL,
    group_name text NOT NULL,
    net_hash text NOT NULL,
    user_id uuid NOT NULL,
    by_id uuid,
    banned_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    lifted_at timestamp with time zone,
    lifted_by text
);

CREATE SEQUENCE public.group_ip_bans_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.group_ip_bans_id_seq OWNED BY public.group_ip_bans.id;

CREATE TABLE public.group_ip_exempt (
    group_name text NOT NULL,
    user_id uuid NOT NULL,
    by_id uuid,
    at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.group_join_requests (
    group_name text NOT NULL,
    user_id uuid NOT NULL,
    invite_code text,
    note text DEFAULT ''::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    ip_banned boolean DEFAULT false NOT NULL,
    CONSTRAINT group_join_requests_note_check CHECK ((char_length(note) <= 200))
);

CREATE TABLE public.group_keepers (
    group_name text NOT NULL,
    user_id uuid NOT NULL,
    added_by uuid,
    added_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.group_key_wraps (
    group_name text NOT NULL,
    epoch integer NOT NULL,
    user_id uuid NOT NULL,
    recipient_kid bytea NOT NULL,
    wrapper_id uuid,
    wrapper_kid bytea NOT NULL,
    epk bytea NOT NULL,
    wrapped bytea NOT NULL,
    sig bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT group_key_wraps_epk_check CHECK ((length(epk) = 32)),
    CONSTRAINT group_key_wraps_recipient_kid_check CHECK ((length(recipient_kid) = 16)),
    CONSTRAINT group_key_wraps_sig_check CHECK ((length(sig) = 64)),
    CONSTRAINT group_key_wraps_wrapped_check CHECK ((length(wrapped) = 40)),
    CONSTRAINT group_key_wraps_wrapper_kid_check CHECK ((length(wrapper_kid) = 16))
);

CREATE TABLE public.group_slugs (
    slug text NOT NULL,
    group_name text NOT NULL,
    made_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.groups (
    name text NOT NULL,
    badge text NOT NULL,
    color text NOT NULL,
    about text DEFAULT ''::text NOT NULL,
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_id uuid,
    icon_at timestamp with time zone,
    banner_at timestamp with time zone,
    public boolean DEFAULT true NOT NULL,
    title text,
    tag integer,
    member_order text DEFAULT 'name'::text NOT NULL,
    owner_role text DEFAULT 'owner'::text NOT NULL,
    adult_content boolean DEFAULT false NOT NULL,
    adult_locked_by uuid,
    text_color text,
    tab_title text,
    renamed_at timestamp with time zone,
    slug text,
    shield_id uuid,
    shield_epoch integer,
    shield_at timestamp with time zone,
    shield_rotate_since timestamp with time zone,
    badge_changed_at timestamp with time zone,
    CONSTRAINT groups_shield_shape CHECK ((((shield_id IS NULL) = (shield_epoch IS NULL)) AND ((shield_id IS NULL) OR (public = false))))
);

CREATE TABLE public.held_names (
    name text NOT NULL,
    user_id uuid NOT NULL,
    until timestamp with time zone NOT NULL
);

CREATE TABLE public.ip_allow (
    id bigint NOT NULL,
    cidr cidr,
    user_id uuid,
    note text DEFAULT ''::text NOT NULL,
    added_by text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by text,
    CONSTRAINT ip_allow_check CHECK (((cidr IS NULL) <> (user_id IS NULL)))
);

CREATE SEQUENCE public.ip_allow_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.ip_allow_id_seq OWNED BY public.ip_allow.id;

CREATE TABLE public.ip_block_log (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    kind text NOT NULL,
    net_hash text,
    user_id uuid,
    group_name text,
    route text NOT NULL,
    provider text
);

CREATE SEQUENCE public.ip_block_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.ip_block_log_id_seq OWNED BY public.ip_block_log.id;

CREATE TABLE public.logins (
    token_hash bytea NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    user_id uuid
);

CREATE TABLE public.media_removed (
    id uuid NOT NULL,
    kind text NOT NULL,
    removed_by uuid,
    removed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_removed_kind_check CHECK ((kind = ANY (ARRAY['image'::text, 'video'::text, 'audio'::text, 'file'::text, 'shield'::text])))
);

CREATE TABLE public.memberships (
    name text NOT NULL,
    group_name text NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id uuid,
    owner boolean DEFAULT false NOT NULL,
    is_primary boolean DEFAULT false NOT NULL
);

CREATE TABLE public.net_hash_key (
    one boolean DEFAULT true NOT NULL,
    key bytea NOT NULL,
    CONSTRAINT net_hash_key_one_check CHECK (one)
);

CREATE TABLE public.notifications (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    actor_id uuid NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    read_at timestamp with time zone,
    sealed boolean DEFAULT false NOT NULL,
    channel text
);

CREATE SEQUENCE public.notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.notifications_id_seq OWNED BY public.notifications.id;

CREATE TABLE public.oauth_identities (
    user_id uuid NOT NULL,
    provider text NOT NULL,
    provider_user_id text NOT NULL,
    email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    display_name text,
    avatar_url text,
    CONSTRAINT oauth_identities_provider_check CHECK ((provider ~ '^[a-z0-9_]{1,32}$'::text))
);

CREATE TABLE public.passkey_logins (
    cred_hash bytea NOT NULL,
    user_id uuid NOT NULL,
    cred_id bytea NOT NULL,
    public_key bytea NOT NULL,
    alg integer NOT NULL,
    sign_count bigint DEFAULT 0 NOT NULL,
    label text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT passkey_logins_alg_check CHECK ((alg = ANY (ARRAY['-7'::integer, '-8'::integer, '-257'::integer]))),
    CONSTRAINT passkey_logins_cred_hash_check CHECK ((length(cred_hash) = 32)),
    CONSTRAINT passkey_logins_cred_id_check CHECK (((length(cred_id) >= 16) AND (length(cred_id) <= 1023))),
    CONSTRAINT passkey_logins_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 40))),
    CONSTRAINT passkey_logins_public_key_check CHECK (((length(public_key) >= 32) AND (length(public_key) <= 1024))),
    CONSTRAINT passkey_logins_sign_count_check CHECK (((sign_count >= 0) AND (sign_count <= '4294967295'::bigint)))
);

CREATE TABLE public.role_members (
    user_id uuid NOT NULL,
    role_id uuid NOT NULL
);

CREATE TABLE public.roles (
    group_name text NOT NULL,
    name text NOT NULL,
    color text NOT NULL,
    perms integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cooldown integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.sealed_line_reactions (
    line_id bigint NOT NULL,
    emoji text NOT NULL,
    user_id uuid NOT NULL,
    reacted_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.sealed_lines (
    id bigint NOT NULL,
    server text NOT NULL,
    channel text NOT NULL,
    from_id uuid,
    epoch integer NOT NULL,
    v smallint NOT NULL,
    env jsonb NOT NULL,
    mid bytea NOT NULL,
    embed_hidden boolean DEFAULT false NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sealed_lines_mid_check CHECK ((length(mid) = 16))
);

CREATE SEQUENCE public.sealed_lines_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.sealed_lines_id_seq OWNED BY public.sealed_lines.id;

CREATE TABLE public.shield_blobs (
    id uuid NOT NULL,
    kind text NOT NULL,
    bytes integer NOT NULL,
    created_by uuid,
    token_id text NOT NULL,
    place_kind text NOT NULL,
    place_dm_a uuid,
    place_dm_b uuid,
    place_group text,
    dm_id bigint,
    posted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    line_id bigint,
    CONSTRAINT shield_blobs_bytes_check CHECK ((bytes > 16)),
    CONSTRAINT shield_blobs_check CHECK ((((place_kind = 'dm'::text) AND (place_dm_a < place_dm_b) AND (place_group IS NULL)) OR ((place_kind = 'group'::text) AND (place_group IS NOT NULL) AND (place_dm_a IS NULL) AND (place_dm_b IS NULL)))),
    CONSTRAINT shield_blobs_kind_check CHECK ((kind = ANY (ARRAY['image'::text, 'video'::text, 'poster'::text, 'audio'::text, 'preview'::text]))),
    CONSTRAINT shield_blobs_place_kind_check CHECK ((place_kind = ANY (ARRAY['dm'::text, 'group'::text])))
);

CREATE TABLE public.shield_blobs_gone (
    id uuid NOT NULL,
    gone_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.shield_key_history (
    kid bytea NOT NULL,
    user_id uuid NOT NULL,
    x25519 bytea NOT NULL,
    ed25519 bytea NOT NULL,
    binding_sig bytea NOT NULL,
    created_ms bigint NOT NULL,
    retired_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT shield_key_history_binding_sig_check CHECK ((length(binding_sig) = 64)),
    CONSTRAINT shield_key_history_ed25519_check CHECK ((length(ed25519) = 32)),
    CONSTRAINT shield_key_history_kid_check CHECK ((length(kid) = 16)),
    CONSTRAINT shield_key_history_x25519_check CHECK ((length(x25519) = 32))
);

CREATE TABLE public.shield_keys (
    user_id uuid NOT NULL,
    kid bytea NOT NULL,
    x25519 bytea NOT NULL,
    ed25519 bytea NOT NULL,
    binding_sig bytea NOT NULL,
    created_ms bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT shield_keys_binding_sig_check CHECK ((length(binding_sig) = 64)),
    CONSTRAINT shield_keys_ed25519_check CHECK ((length(ed25519) = 32)),
    CONSTRAINT shield_keys_kid_check CHECK ((length(kid) = 16)),
    CONSTRAINT shield_keys_x25519_check CHECK ((length(x25519) = 32))
);

CREATE TABLE public.shield_passkeys (
    cred_hash bytea NOT NULL,
    user_id uuid NOT NULL,
    cred_id bytea NOT NULL,
    prf_salt bytea NOT NULL,
    kid bytea NOT NULL,
    iv bytea NOT NULL,
    ct bytea NOT NULL,
    label text NOT NULL,
    aaguid bytea,
    transports text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    CONSTRAINT shield_passkeys_aaguid_check CHECK (((aaguid IS NULL) OR (length(aaguid) = 16))),
    CONSTRAINT shield_passkeys_cred_hash_check CHECK ((length(cred_hash) = 32)),
    CONSTRAINT shield_passkeys_cred_id_check CHECK (((length(cred_id) >= 16) AND (length(cred_id) <= 1023))),
    CONSTRAINT shield_passkeys_ct_check CHECK ((length(ct) = 80)),
    CONSTRAINT shield_passkeys_iv_check CHECK ((length(iv) = 12)),
    CONSTRAINT shield_passkeys_kid_check CHECK ((length(kid) = 16)),
    CONSTRAINT shield_passkeys_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 40))),
    CONSTRAINT shield_passkeys_prf_salt_check CHECK ((length(prf_salt) = 32))
);

CREATE TABLE public.site_news (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    href text,
    published_at timestamp with time zone,
    actor text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.timeouts (
    group_name text NOT NULL,
    user_id uuid NOT NULL,
    until timestamp with time zone NOT NULL,
    by_id uuid,
    reason text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.uploads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key text,
    kind text NOT NULL,
    uploader_id uuid,
    uploader_name text,
    uploader_ip text,
    sha256 text NOT NULL,
    bytes integer NOT NULL,
    mime text NOT NULL,
    nsfw boolean DEFAULT false NOT NULL,
    graphic boolean DEFAULT false NOT NULL,
    categories jsonb,
    scores jsonb,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT uploads_status_check CHECK ((status = ANY (ARRAY['accepted'::text, 'rejected'::text])))
);

CREATE TABLE public.user_group_favorites (
    user_id uuid NOT NULL,
    group_name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.users (
    name text NOT NULL,
    bio text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    password_hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    avatar bytea,
    avatar_at timestamp with time zone,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    renamed_at timestamp with time zone,
    socials jsonb DEFAULT '{"size": "medium", "links": [], "layout": "row"}'::jsonb NOT NULL,
    about text DEFAULT ''::text NOT NULL,
    notify jsonb DEFAULT '{}'::jsonb NOT NULL,
    about_page jsonb DEFAULT '{"blocks": []}'::jsonb NOT NULL,
    about_draft jsonb,
    about_published jsonb,
    custom_avatar_at timestamp with time zone,
    groups_cap integer,
    about_presets jsonb,
    status text DEFAULT 'online'::text NOT NULL,
    CONSTRAINT users_groups_cap_check CHECK (((groups_cap >= 1) AND (groups_cap <= 100)))
);

CREATE TABLE public.voice_sessions (
    id bigint NOT NULL,
    server text NOT NULL,
    channel text NOT NULL,
    user_id uuid NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    left_at timestamp with time zone
);

CREATE SEQUENCE public.voice_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.voice_sessions_id_seq OWNED BY public.voice_sessions.id;

ALTER TABLE ONLY public.deploys ALTER COLUMN id SET DEFAULT nextval('public.deploys_id_seq'::regclass);

ALTER TABLE ONLY public.dms ALTER COLUMN id SET DEFAULT nextval('public.dms_id_seq'::regclass);

ALTER TABLE ONLY public.fleet_audit ALTER COLUMN id SET DEFAULT nextval('public.fleet_audit_id_seq'::regclass);

ALTER TABLE ONLY public.group_ip_bans ALTER COLUMN id SET DEFAULT nextval('public.group_ip_bans_id_seq'::regclass);

ALTER TABLE ONLY public.ip_allow ALTER COLUMN id SET DEFAULT nextval('public.ip_allow_id_seq'::regclass);

ALTER TABLE ONLY public.ip_block_log ALTER COLUMN id SET DEFAULT nextval('public.ip_block_log_id_seq'::regclass);

ALTER TABLE ONLY public.notifications ALTER COLUMN id SET DEFAULT nextval('public.notifications_id_seq'::regclass);

ALTER TABLE ONLY public.sealed_lines ALTER COLUMN id SET DEFAULT nextval('public.sealed_lines_id_seq'::regclass);

ALTER TABLE ONLY public.voice_sessions ALTER COLUMN id SET DEFAULT nextval('public.voice_sessions_id_seq'::regclass);

ALTER TABLE ONLY public.about_files
    ADD CONSTRAINT about_files_pkey PRIMARY KEY (name, id);

ALTER TABLE ONLY public.account_nets
    ADD CONSTRAINT account_nets_pkey PRIMARY KEY (user_id, net_hash);

ALTER TABLE ONLY public.admin_accounts
    ADD CONSTRAINT admin_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.admin_accounts
    ADD CONSTRAINT admin_accounts_username_key UNIQUE (username);

ALTER TABLE ONLY public.admin_pins
    ADD CONSTRAINT admin_pins_pkey PRIMARY KEY (name);

ALTER TABLE ONLY public.bans
    ADD CONSTRAINT bans_pkey PRIMARY KEY (group_name, user_id);

ALTER TABLE ONLY public.board_anon_chats
    ADD CONSTRAINT board_anon_chats_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.board_anon_chats
    ADD CONSTRAINT board_anon_chats_request_id_key UNIQUE (request_id);

ALTER TABLE ONLY public.board_anon_members
    ADD CONSTRAINT board_anon_members_pkey PRIMARY KEY (chat_id, poster_hash);

ALTER TABLE ONLY public.board_anon_messages
    ADD CONSTRAINT board_anon_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.board_anon_requests
    ADD CONSTRAINT board_anon_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.board_anons
    ADD CONSTRAINT board_anons_pkey PRIMARY KEY (thread_id, poster_hash);

ALTER TABLE ONLY public.board_anons
    ADD CONSTRAINT board_anons_thread_id_anon_key UNIQUE (thread_id, anon);

ALTER TABLE ONLY public.board_bans
    ADD CONSTRAINT board_bans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.board_continuations
    ADD CONSTRAINT board_continuations_pkey PRIMARY KEY (from_id, to_id);

ALTER TABLE ONLY public.board_continuations
    ADD CONSTRAINT board_continuations_to_id_key UNIQUE (to_id);

ALTER TABLE ONLY public.board_filter_boards
    ADD CONSTRAINT board_filter_boards_pkey PRIMARY KEY (user_id, board_id);

ALTER TABLE ONLY public.board_filter_hides
    ADD CONSTRAINT board_filter_hides_pkey PRIMARY KEY (user_id, thread_id);

ALTER TABLE ONLY public.board_filter_words
    ADD CONSTRAINT board_filter_words_pkey PRIMARY KEY (user_id, word);

ALTER TABLE ONLY public.board_post_files
    ADD CONSTRAINT board_post_files_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.board_post_images
    ADD CONSTRAINT board_post_images_image_id_key UNIQUE (image_id);

ALTER TABLE ONLY public.board_post_images
    ADD CONSTRAINT board_post_images_pkey PRIMARY KEY (post_id, "position");

ALTER TABLE ONLY public.board_post_removals
    ADD CONSTRAINT board_post_removals_pkey PRIMARY KEY (public_id);

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_public_id_key UNIQUE (public_id);

ALTER TABLE ONLY public.board_threads
    ADD CONSTRAINT board_threads_board_id_slug_key UNIQUE (board_id, slug);

ALTER TABLE ONLY public.board_threads
    ADD CONSTRAINT board_threads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.board_watches
    ADD CONSTRAINT board_watches_pkey PRIMARY KEY (user_id, thread_id);

ALTER TABLE ONLY public.boards
    ADD CONSTRAINT boards_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.boards
    ADD CONSTRAINT boards_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.channel_mutes
    ADD CONSTRAINT channel_mutes_pkey PRIMARY KEY (user_id, server, channel);

ALTER TABLE ONLY public.channel_pins
    ADD CONSTRAINT channel_pins_pkey PRIMARY KEY (server, channel, message_id);

ALTER TABLE ONLY public.channel_roles
    ADD CONSTRAINT channel_roles_pkey PRIMARY KEY (server, channel, role_id);

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_pkey PRIMARY KEY (server, name);

ALTER TABLE ONLY public.chat_audio
    ADD CONSTRAINT chat_audio_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.chat_embeds
    ADD CONSTRAINT chat_embeds_pkey PRIMARY KEY (channel, line_id);

ALTER TABLE ONLY public.chat_images
    ADD CONSTRAINT chat_images_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.chat_lines
    ADD CONSTRAINT chat_lines_pkey PRIMARY KEY (channel, id);

ALTER TABLE ONLY public.chat_reactions
    ADD CONSTRAINT chat_reactions_pkey PRIMARY KEY (channel, line_id, emoji, user_id);

ALTER TABLE ONLY public.chat_videos
    ADD CONSTRAINT chat_videos_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.client_build_events
    ADD CONSTRAINT client_build_events_pkey PRIMARY KEY (hour, build, kind);

ALTER TABLE ONLY public.deploys
    ADD CONSTRAINT deploys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.diary_entries
    ADD CONSTRAINT diary_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.dm_reactions
    ADD CONSTRAINT dm_reactions_pkey PRIMARY KEY (dm_id, emoji, user_id);

ALTER TABLE ONLY public.dm_reads
    ADD CONSTRAINT dm_reads_pkey PRIMARY KEY (reader_id, peer_id);

ALTER TABLE ONLY public.dm_shield
    ADD CONSTRAINT dm_shield_pkey PRIMARY KEY (a, b);

ALTER TABLE ONLY public.dm_shield_requests
    ADD CONSTRAINT dm_shield_requests_pkey PRIMARY KEY (a, b);

ALTER TABLE ONLY public.dms
    ADD CONSTRAINT dms_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fleet_audit
    ADD CONSTRAINT fleet_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_pkey PRIMARY KEY (follower_id, followed_id);

ALTER TABLE ONLY public.group_automod
    ADD CONSTRAINT group_automod_pkey PRIMARY KEY (group_name);

ALTER TABLE ONLY public.group_banned_words
    ADD CONSTRAINT group_banned_words_pkey PRIMARY KEY (group_name, normalized);

ALTER TABLE ONLY public.group_emotes
    ADD CONSTRAINT group_emotes_group_name_name_key UNIQUE (group_name, name);

ALTER TABLE ONLY public.group_emotes
    ADD CONSTRAINT group_emotes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.group_epochs
    ADD CONSTRAINT group_epochs_pkey PRIMARY KEY (group_name, epoch);

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT group_invites_pkey PRIMARY KEY (code);

ALTER TABLE ONLY public.group_ip_bans
    ADD CONSTRAINT group_ip_bans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.group_ip_exempt
    ADD CONSTRAINT group_ip_exempt_pkey PRIMARY KEY (group_name, user_id);

ALTER TABLE ONLY public.group_join_requests
    ADD CONSTRAINT group_join_requests_pkey PRIMARY KEY (group_name, user_id);

ALTER TABLE ONLY public.group_keepers
    ADD CONSTRAINT group_keepers_pkey PRIMARY KEY (group_name, user_id);

ALTER TABLE ONLY public.group_key_wraps
    ADD CONSTRAINT group_key_wraps_pkey PRIMARY KEY (group_name, epoch, user_id, recipient_kid);

ALTER TABLE ONLY public.group_slugs
    ADD CONSTRAINT group_slugs_pkey PRIMARY KEY (slug);

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_pkey PRIMARY KEY (name);

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_shield_id_key UNIQUE (shield_id);

ALTER TABLE ONLY public.held_names
    ADD CONSTRAINT held_names_pkey PRIMARY KEY (name);

ALTER TABLE ONLY public.ip_allow
    ADD CONSTRAINT ip_allow_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ip_block_log
    ADD CONSTRAINT ip_block_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.logins
    ADD CONSTRAINT logins_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY public.media_removed
    ADD CONSTRAINT media_removed_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (name, group_name);

ALTER TABLE ONLY public.net_hash_key
    ADD CONSTRAINT net_hash_key_pkey PRIMARY KEY (one);

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.oauth_identities
    ADD CONSTRAINT oauth_identities_provider_provider_user_id_key UNIQUE (provider, provider_user_id);

ALTER TABLE ONLY public.oauth_identities
    ADD CONSTRAINT oauth_identities_user_id_provider_key UNIQUE (user_id, provider);

ALTER TABLE ONLY public.passkey_logins
    ADD CONSTRAINT passkey_logins_pkey PRIMARY KEY (cred_hash);

ALTER TABLE ONLY public.role_members
    ADD CONSTRAINT role_members_pkey PRIMARY KEY (role_id, user_id);

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_group_name_name_key UNIQUE (group_name, name);

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sealed_line_reactions
    ADD CONSTRAINT sealed_line_reactions_pkey PRIMARY KEY (line_id, emoji, user_id);

ALTER TABLE ONLY public.sealed_lines
    ADD CONSTRAINT sealed_lines_from_id_mid_key UNIQUE (from_id, mid);

ALTER TABLE ONLY public.sealed_lines
    ADD CONSTRAINT sealed_lines_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shield_blobs_gone
    ADD CONSTRAINT shield_blobs_gone_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shield_blobs
    ADD CONSTRAINT shield_blobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.shield_key_history
    ADD CONSTRAINT shield_key_history_pkey PRIMARY KEY (kid);

ALTER TABLE ONLY public.shield_keys
    ADD CONSTRAINT shield_keys_kid_key UNIQUE (kid);

ALTER TABLE ONLY public.shield_keys
    ADD CONSTRAINT shield_keys_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.shield_passkeys
    ADD CONSTRAINT shield_passkeys_pkey PRIMARY KEY (cred_hash);

ALTER TABLE ONLY public.site_news
    ADD CONSTRAINT site_news_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.site_news
    ADD CONSTRAINT site_news_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.timeouts
    ADD CONSTRAINT timeouts_pkey PRIMARY KEY (group_name, user_id);

ALTER TABLE ONLY public.uploads
    ADD CONSTRAINT uploads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_group_favorites
    ADD CONSTRAINT user_group_favorites_pkey PRIMARY KEY (user_id, group_name);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (name);

ALTER TABLE ONLY public.voice_sessions
    ADD CONSTRAINT voice_sessions_pkey PRIMARY KEY (id);

CREATE INDEX account_nets_last_seen_idx ON public.account_nets USING btree (last_seen);

CREATE INDEX account_nets_net_idx ON public.account_nets USING btree (net_hash, last_seen);

CREATE INDEX bans_recent_idx ON public.bans USING btree (group_name, banned_at DESC, user_id DESC);

CREATE INDEX board_anon_messages_chat_idx ON public.board_anon_messages USING btree (chat_id, id);

CREATE INDEX board_anon_requests_inbox_idx ON public.board_anon_requests USING btree (to_hash, created_at DESC) WHERE (status = 'pending'::text);

CREATE UNIQUE INDEX board_anon_requests_open_idx ON public.board_anon_requests USING btree (to_public_id, from_hash) WHERE (status = 'pending'::text);

CREATE INDEX board_anon_requests_user_idx ON public.board_anon_requests USING btree (to_user, created_at DESC) WHERE ((to_user IS NOT NULL) AND (status = 'pending'::text));

CREATE INDEX board_bans_net_idx ON public.board_bans USING btree (net_hash) WHERE ((lifted_at IS NULL) AND (net_hash IS NOT NULL));

CREATE INDEX board_bans_poster_idx ON public.board_bans USING btree (poster_hash) WHERE ((lifted_at IS NULL) AND (poster_hash IS NOT NULL));

CREATE INDEX board_bans_user_idx ON public.board_bans USING btree (user_id) WHERE ((lifted_at IS NULL) AND (user_id IS NOT NULL));

CREATE INDEX board_continuations_to_idx ON public.board_continuations USING btree (to_id);

CREATE INDEX board_post_files_claim_expiry_idx ON public.board_post_files USING btree (claim_expires_at) WHERE ((posted_at IS NULL) AND (claim_expires_at IS NOT NULL));

CREATE UNIQUE INDEX board_post_files_post_id_key ON public.board_post_files USING btree (post_id) WHERE (post_id IS NOT NULL);

CREATE INDEX board_post_files_sha256_idx ON public.board_post_files USING btree (sha256);

CREATE UNIQUE INDEX board_post_files_video_id_key ON public.board_post_files USING btree (video_id) WHERE (video_id IS NOT NULL);

CREATE INDEX board_posts_net_idx ON public.board_posts USING btree (net_hash) WHERE (net_hash IS NOT NULL);

CREATE UNIQUE INDEX board_posts_one_audio ON public.board_posts USING btree (audio_id) WHERE (audio_id IS NOT NULL);

CREATE UNIQUE INDEX board_posts_one_image ON public.board_posts USING btree (image_id) WHERE (image_id IS NOT NULL);

CREATE UNIQUE INDEX board_posts_one_op ON public.board_posts USING btree (thread_id) WHERE is_op;

CREATE INDEX board_posts_poster_idx ON public.board_posts USING btree (poster_hash, public_id DESC);

CREATE INDEX board_posts_reply_idx ON public.board_posts USING btree (reply_to) WHERE (reply_to IS NOT NULL);

CREATE INDEX board_posts_thread_idx ON public.board_posts USING btree (thread_id, public_id);

CREATE INDEX board_threads_archive_idx ON public.board_threads USING btree (board_id, archived_at DESC, id DESC) WHERE (archived_at IS NOT NULL);

CREATE INDEX board_threads_author_idx ON public.board_threads USING btree (author_id, created_at DESC) WHERE (author_id IS NOT NULL);

CREATE INDEX board_threads_catalogue_idx ON public.board_threads USING btree (board_id, sticky DESC, sunk, bumped_at DESC, id DESC) WHERE (archived_at IS NULL);

CREATE INDEX board_threads_prune_idx ON public.board_threads USING btree (board_id, bumped_at, id) WHERE ((archived_at IS NULL) AND (NOT sticky));

CREATE INDEX board_watches_user_idx ON public.board_watches USING btree (user_id, created_at DESC);

CREATE INDEX boards_active_idx ON public.boards USING btree ("position", slug) WHERE (archived_at IS NULL);

CREATE INDEX channel_pins_newest_idx ON public.channel_pins USING btree (server, channel, pinned_at DESC);

CREATE INDEX channel_roles_role_idx ON public.channel_roles USING btree (role_id);

CREATE UNIQUE INDEX channels_one_home ON public.channels USING btree (server) WHERE home;

CREATE UNIQUE INDEX channels_uid_idx ON public.channels USING btree (uid);

CREATE INDEX chat_audio_claim_expiry_idx ON public.chat_audio USING btree (claim_expires_at) WHERE ((posted_at IS NULL) AND (claim_expires_at IS NOT NULL));

CREATE INDEX chat_audio_unposted_idx ON public.chat_audio USING btree (created_at) WHERE (posted_at IS NULL);

CREATE INDEX chat_images_claim_expiry_idx ON public.chat_images USING btree (claim_expires_at) WHERE ((posted_at IS NULL) AND (claim_expires_at IS NOT NULL));

CREATE INDEX chat_images_unposted_idx ON public.chat_images USING btree (created_at) WHERE (posted_at IS NULL);

CREATE INDEX chat_lines_channel_idx ON public.chat_lines USING btree (channel, at, seq);

CREATE INDEX chat_lines_image_idx ON public.chat_lines USING btree (channel, at, seq) WHERE (image IS NOT NULL);

CREATE INDEX chat_lines_link_idx ON public.chat_lines USING btree (channel, at, seq) WHERE has_link;

CREATE INDEX chat_lines_search_idx ON public.chat_lines USING gin (search);

CREATE INDEX chat_lines_user_idx ON public.chat_lines USING btree (user_id, channel, at, seq);

CREATE INDEX chat_lines_video_idx ON public.chat_lines USING btree (channel, at, seq) WHERE (video IS NOT NULL);

CREATE INDEX chat_videos_claim_expiry_idx ON public.chat_videos USING btree (claim_expires_at) WHERE ((posted_at IS NULL) AND (claim_expires_at IS NOT NULL));

CREATE INDEX chat_videos_poster_idx ON public.chat_videos USING btree (poster) WHERE (poster IS NOT NULL);

CREATE INDEX chat_videos_unposted_idx ON public.chat_videos USING btree (created_at) WHERE (posted_at IS NULL);

CREATE INDEX diary_entries_user_idx ON public.diary_entries USING btree (user_id, created_at DESC);

CREATE INDEX dms_from_idx ON public.dms USING btree (from_id, id DESC);

CREATE UNIQUE INDEX dms_sealed_mid_idx ON public.dms USING btree (from_id, sealed_mid) WHERE (sealed_mid IS NOT NULL);

CREATE INDEX dms_thread_idx ON public.dms USING btree (LEAST(from_id, to_id), GREATEST(from_id, to_id), id DESC);

CREATE INDEX dms_to_idx ON public.dms USING btree (to_id, id DESC);

CREATE INDEX fleet_audit_at ON public.fleet_audit USING btree (at);

CREATE INDEX fleet_audit_session ON public.fleet_audit USING btree (session, id);

CREATE INDEX follows_followed_idx ON public.follows USING btree (followed_id, followed_at DESC);

CREATE INDEX group_automod_warns_user_idx ON public.group_automod_warns USING btree (group_name, user_id, at);

CREATE INDEX group_banned_words_recent_idx ON public.group_banned_words USING btree (group_name, created_at DESC, normalized DESC);

CREATE INDEX group_invites_group_idx ON public.group_invites USING btree (group_name, created_at DESC);

CREATE INDEX group_ip_bans_active_idx ON public.group_ip_bans USING btree (group_name, net_hash) WHERE (lifted_at IS NULL);

CREATE INDEX group_ip_bans_user_idx ON public.group_ip_bans USING btree (user_id);

CREATE INDEX group_key_wraps_user_idx ON public.group_key_wraps USING btree (user_id, group_name, epoch DESC);

CREATE INDEX group_slugs_group_idx ON public.group_slugs USING btree (group_name);

CREATE UNIQUE INDEX groups_slug_idx ON public.groups USING btree (slug);

CREATE INDEX ip_allow_user_idx ON public.ip_allow USING btree (user_id) WHERE ((revoked_at IS NULL) AND (user_id IS NOT NULL));

CREATE INDEX ip_block_log_at_idx ON public.ip_block_log USING btree (at DESC);

CREATE INDEX logins_name_idx ON public.logins USING btree (name);

CREATE INDEX logins_user_idx ON public.logins USING btree (user_id);

CREATE INDEX memberships_group_idx ON public.memberships USING btree (group_name);

CREATE UNIQUE INDEX memberships_one_primary_idx ON public.memberships USING btree (user_id) WHERE is_primary;

CREATE UNIQUE INDEX memberships_user_group_idx ON public.memberships USING btree (user_id, group_name);

CREATE INDEX notifications_user_idx ON public.notifications USING btree (user_id, id DESC);

CREATE INDEX passkey_logins_user_idx ON public.passkey_logins USING btree (user_id, created_at);

CREATE INDEX role_members_user_idx ON public.role_members USING btree (user_id);

CREATE INDEX sealed_lines_channel_idx ON public.sealed_lines USING btree (server, channel, id DESC);

CREATE INDEX sealed_lines_user_idx ON public.sealed_lines USING btree (from_id, server, id DESC);

CREATE INDEX shield_blobs_dm_idx ON public.shield_blobs USING btree (dm_id) WHERE (dm_id IS NOT NULL);

CREATE INDEX shield_blobs_line_idx ON public.shield_blobs USING btree (line_id) WHERE (line_id IS NOT NULL);

CREATE INDEX shield_blobs_unposted_idx ON public.shield_blobs USING btree (created_at) WHERE (posted_at IS NULL);

CREATE INDEX shield_key_history_user_idx ON public.shield_key_history USING btree (user_id, retired_at DESC);

CREATE INDEX shield_passkeys_user_idx ON public.shield_passkeys USING btree (user_id, created_at);

CREATE INDEX site_news_published_idx ON public.site_news USING btree (published_at DESC) WHERE (published_at IS NOT NULL);

CREATE INDEX timeouts_recent_idx ON public.timeouts USING btree (group_name, created_at DESC, user_id DESC);

CREATE INDEX uploads_sha256_idx ON public.uploads USING btree (sha256);

CREATE INDEX uploads_uploader_idx ON public.uploads USING btree (uploader_id, created_at);

CREATE INDEX user_group_favorites_group_idx ON public.user_group_favorites USING btree (group_name);

CREATE UNIQUE INDEX users_id_idx ON public.users USING btree (id);

CREATE INDEX users_name_prefix_idx ON public.users USING btree (name text_pattern_ops);

CREATE INDEX users_name_trgm_idx ON public.users USING gin (name public.gin_trgm_ops);

CREATE INDEX users_people_idx ON public.users USING btree (((password_hash IS NOT NULL)) DESC, updated_at DESC);

CREATE INDEX voice_sessions_user_idx ON public.voice_sessions USING btree (user_id, joined_at DESC);

CREATE TRIGGER board_threads_thread_count AFTER INSERT OR DELETE OR UPDATE OF archived_at ON public.board_threads FOR EACH ROW EXECUTE FUNCTION public.board_thread_count();

CREATE TRIGGER fleet_audit_no_truncate BEFORE TRUNCATE ON public.fleet_audit FOR EACH STATEMENT EXECUTE FUNCTION public.fleet_audit_append_only();

CREATE TRIGGER fleet_audit_no_update BEFORE DELETE OR UPDATE ON public.fleet_audit FOR EACH ROW EXECUTE FUNCTION public.fleet_audit_append_only();

CREATE TRIGGER shield_blobs_gone_after_delete AFTER DELETE ON public.shield_blobs FOR EACH ROW EXECUTE FUNCTION public.shield_blob_gone();

ALTER TABLE ONLY public.account_nets
    ADD CONSTRAINT account_nets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.admin_accounts
    ADD CONSTRAINT admin_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.admin_pins
    ADD CONSTRAINT admin_pins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bans
    ADD CONSTRAINT bans_by_id_fkey FOREIGN KEY (by_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.bans
    ADD CONSTRAINT bans_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.bans
    ADD CONSTRAINT bans_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.board_anon_chats
    ADD CONSTRAINT board_anon_chats_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.board_anon_requests(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_anon_members
    ADD CONSTRAINT board_anon_members_chat_id_fkey FOREIGN KEY (chat_id) REFERENCES public.board_anon_chats(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_anon_members
    ADD CONSTRAINT board_anon_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_anon_messages
    ADD CONSTRAINT board_anon_messages_chat_id_fkey FOREIGN KEY (chat_id) REFERENCES public.board_anon_chats(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_anon_requests
    ADD CONSTRAINT board_anon_requests_from_user_fkey FOREIGN KEY (from_user) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_anon_requests
    ADD CONSTRAINT board_anon_requests_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.board_threads(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_anon_requests
    ADD CONSTRAINT board_anon_requests_to_user_fkey FOREIGN KEY (to_user) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_anons
    ADD CONSTRAINT board_anons_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.board_threads(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_bans
    ADD CONSTRAINT board_bans_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_continuations
    ADD CONSTRAINT board_continuations_from_id_fkey FOREIGN KEY (from_id) REFERENCES public.board_threads(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_continuations
    ADD CONSTRAINT board_continuations_to_id_fkey FOREIGN KEY (to_id) REFERENCES public.board_threads(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_filter_boards
    ADD CONSTRAINT board_filter_boards_board_id_fkey FOREIGN KEY (board_id) REFERENCES public.boards(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_filter_boards
    ADD CONSTRAINT board_filter_boards_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_filter_hides
    ADD CONSTRAINT board_filter_hides_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.board_threads(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_filter_hides
    ADD CONSTRAINT board_filter_hides_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_filter_words
    ADD CONSTRAINT board_filter_words_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_post_files
    ADD CONSTRAINT board_post_files_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.board_post_files
    ADD CONSTRAINT board_post_files_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.board_posts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_post_files
    ADD CONSTRAINT board_post_files_poster_fkey FOREIGN KEY (poster) REFERENCES public.chat_images(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.board_post_files
    ADD CONSTRAINT board_post_files_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.chat_videos(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_post_images
    ADD CONSTRAINT board_post_images_image_id_fkey FOREIGN KEY (image_id) REFERENCES public.chat_images(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_post_images
    ADD CONSTRAINT board_post_images_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.board_posts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_post_removals
    ADD CONSTRAINT board_post_removals_file_id_fkey FOREIGN KEY (file_id) REFERENCES public.board_post_files(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_post_removals
    ADD CONSTRAINT board_post_removals_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.board_threads(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_anon_fkey FOREIGN KEY (thread_id, poster_hash) REFERENCES public.board_anons(thread_id, poster_hash) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_audio_fkey FOREIGN KEY (audio_id) REFERENCES public.chat_audio(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_image_fkey FOREIGN KEY (image_id) REFERENCES public.chat_images(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_reply_to_fkey FOREIGN KEY (reply_to) REFERENCES public.board_posts(public_id) ON DELETE SET NULL;

ALTER TABLE ONLY public.board_posts
    ADD CONSTRAINT board_posts_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.board_threads(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_threads
    ADD CONSTRAINT board_threads_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_threads
    ADD CONSTRAINT board_threads_board_id_fkey FOREIGN KEY (board_id) REFERENCES public.boards(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_watches
    ADD CONSTRAINT board_watches_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.board_threads(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.board_watches
    ADD CONSTRAINT board_watches_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.channel_mutes
    ADD CONSTRAINT channel_mutes_server_channel_fkey FOREIGN KEY (server, channel) REFERENCES public.channels(server, name) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.channel_mutes
    ADD CONSTRAINT channel_mutes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.channel_pins
    ADD CONSTRAINT channel_pins_pinned_by_fkey FOREIGN KEY (pinned_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.channel_pins
    ADD CONSTRAINT channel_pins_server_channel_fkey FOREIGN KEY (server, channel) REFERENCES public.channels(server, name) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.channel_pins
    ADD CONSTRAINT channel_pins_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.channel_roles
    ADD CONSTRAINT channel_roles_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.channel_roles
    ADD CONSTRAINT channel_roles_server_channel_fkey FOREIGN KEY (server, channel) REFERENCES public.channels(server, name) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.channels
    ADD CONSTRAINT channels_server_fkey FOREIGN KEY (server) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.chat_audio
    ADD CONSTRAINT chat_audio_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.chat_images
    ADD CONSTRAINT chat_images_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.chat_lines
    ADD CONSTRAINT chat_lines_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.chat_reactions
    ADD CONSTRAINT chat_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.chat_videos
    ADD CONSTRAINT chat_videos_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.chat_videos
    ADD CONSTRAINT chat_videos_poster_fkey FOREIGN KEY (poster) REFERENCES public.chat_images(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.diary_entries
    ADD CONSTRAINT diary_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.dm_reactions
    ADD CONSTRAINT dm_reactions_dm_id_fkey FOREIGN KEY (dm_id) REFERENCES public.dms(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dm_reactions
    ADD CONSTRAINT dm_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dm_reads
    ADD CONSTRAINT dm_reads_peer_id_fkey FOREIGN KEY (peer_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dm_reads
    ADD CONSTRAINT dm_reads_reader_id_fkey FOREIGN KEY (reader_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dm_shield
    ADD CONSTRAINT dm_shield_a_fkey FOREIGN KEY (a) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dm_shield
    ADD CONSTRAINT dm_shield_b_fkey FOREIGN KEY (b) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dm_shield
    ADD CONSTRAINT dm_shield_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.dm_shield
    ADD CONSTRAINT dm_shield_control_id_fkey FOREIGN KEY (control_id) REFERENCES public.dms(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.dm_shield_requests
    ADD CONSTRAINT dm_shield_requests_a_fkey FOREIGN KEY (a) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dm_shield_requests
    ADD CONSTRAINT dm_shield_requests_b_fkey FOREIGN KEY (b) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dm_shield_requests
    ADD CONSTRAINT dm_shield_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dms
    ADD CONSTRAINT dms_from_id_fkey FOREIGN KEY (from_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.dms
    ADD CONSTRAINT dms_to_id_fkey FOREIGN KEY (to_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_followed_id_fkey FOREIGN KEY (followed_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.follows
    ADD CONSTRAINT follows_follower_id_fkey FOREIGN KEY (follower_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_automod
    ADD CONSTRAINT group_automod_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_automod_warns
    ADD CONSTRAINT group_automod_warns_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_automod_warns
    ADD CONSTRAINT group_automod_warns_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_banned_words
    ADD CONSTRAINT group_banned_words_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.group_banned_words
    ADD CONSTRAINT group_banned_words_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_emotes
    ADD CONSTRAINT group_emotes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.group_emotes
    ADD CONSTRAINT group_emotes_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_epochs
    ADD CONSTRAINT group_epochs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.group_epochs
    ADD CONSTRAINT group_epochs_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT group_invites_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.group_invites
    ADD CONSTRAINT group_invites_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_ip_bans
    ADD CONSTRAINT group_ip_bans_by_id_fkey FOREIGN KEY (by_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.group_ip_bans
    ADD CONSTRAINT group_ip_bans_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_ip_bans
    ADD CONSTRAINT group_ip_bans_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_ip_exempt
    ADD CONSTRAINT group_ip_exempt_by_id_fkey FOREIGN KEY (by_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.group_ip_exempt
    ADD CONSTRAINT group_ip_exempt_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_ip_exempt
    ADD CONSTRAINT group_ip_exempt_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_join_requests
    ADD CONSTRAINT group_join_requests_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_join_requests
    ADD CONSTRAINT group_join_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_keepers
    ADD CONSTRAINT group_keepers_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.group_keepers
    ADD CONSTRAINT group_keepers_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_keepers
    ADD CONSTRAINT group_keepers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_keepers
    ADD CONSTRAINT group_keepers_user_id_group_name_fkey FOREIGN KEY (user_id, group_name) REFERENCES public.memberships(user_id, group_name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_key_wraps
    ADD CONSTRAINT group_key_wraps_group_name_epoch_fkey FOREIGN KEY (group_name, epoch) REFERENCES public.group_epochs(group_name, epoch) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_key_wraps
    ADD CONSTRAINT group_key_wraps_user_id_group_name_fkey FOREIGN KEY (user_id, group_name) REFERENCES public.memberships(user_id, group_name) ON DELETE CASCADE;

ALTER TABLE ONLY public.group_key_wraps
    ADD CONSTRAINT group_key_wraps_wrapper_id_fkey FOREIGN KEY (wrapper_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.group_slugs
    ADD CONSTRAINT group_slugs_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(name) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.held_names
    ADD CONSTRAINT held_names_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ip_allow
    ADD CONSTRAINT ip_allow_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.logins
    ADD CONSTRAINT logins_name_fkey FOREIGN KEY (name) REFERENCES public.users(name) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.logins
    ADD CONSTRAINT logins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.media_removed
    ADD CONSTRAINT media_removed_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_name_fkey FOREIGN KEY (name) REFERENCES public.users(name) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.memberships
    ADD CONSTRAINT memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.oauth_identities
    ADD CONSTRAINT oauth_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.passkey_logins
    ADD CONSTRAINT passkey_logins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.role_members
    ADD CONSTRAINT role_members_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.role_members
    ADD CONSTRAINT role_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_line_reactions
    ADD CONSTRAINT sealed_line_reactions_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.sealed_lines(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_line_reactions
    ADD CONSTRAINT sealed_line_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_lines
    ADD CONSTRAINT sealed_lines_from_id_fkey FOREIGN KEY (from_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sealed_lines
    ADD CONSTRAINT sealed_lines_server_channel_fkey FOREIGN KEY (server, channel) REFERENCES public.channels(server, name) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.shield_blobs
    ADD CONSTRAINT shield_blobs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.shield_blobs
    ADD CONSTRAINT shield_blobs_dm_id_fkey FOREIGN KEY (dm_id) REFERENCES public.dms(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.shield_blobs
    ADD CONSTRAINT shield_blobs_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.sealed_lines(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.shield_blobs
    ADD CONSTRAINT shield_blobs_place_dm_a_fkey FOREIGN KEY (place_dm_a) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shield_blobs
    ADD CONSTRAINT shield_blobs_place_dm_b_fkey FOREIGN KEY (place_dm_b) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shield_blobs
    ADD CONSTRAINT shield_blobs_place_group_fkey FOREIGN KEY (place_group) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.shield_key_history
    ADD CONSTRAINT shield_key_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shield_keys
    ADD CONSTRAINT shield_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.shield_passkeys
    ADD CONSTRAINT shield_passkeys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.timeouts
    ADD CONSTRAINT timeouts_by_id_fkey FOREIGN KEY (by_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.timeouts
    ADD CONSTRAINT timeouts_group_name_fkey FOREIGN KEY (group_name) REFERENCES public.groups(name) ON DELETE CASCADE;

ALTER TABLE ONLY public.timeouts
    ADD CONSTRAINT timeouts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.uploads
    ADD CONSTRAINT uploads_uploader_id_fkey FOREIGN KEY (uploader_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.user_group_favorites
    ADD CONSTRAINT user_group_favorites_user_id_group_name_fkey FOREIGN KEY (user_id, group_name) REFERENCES public.memberships(user_id, group_name) ON DELETE CASCADE;

ALTER TABLE ONLY public.voice_sessions
    ADD CONSTRAINT voice_sessions_server_channel_fkey FOREIGN KEY (server, channel) REFERENCES public.channels(server, name) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.voice_sessions
    ADD CONSTRAINT voice_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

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
