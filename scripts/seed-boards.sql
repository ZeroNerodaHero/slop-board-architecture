DO $$
DECLARE
    b record;
    t_id uuid;
    img uuid;
    img2 uuid;
    voice uuid;
    post_id uuid;
    opener bigint;
    n int;
    r int;
    i int;
    stem text;
    suffix text;
    seed_id uuid;
    subjects text[] := ARRAY['fan curve on the bench', 'fan curve on the bench', 'rain on the glass', 'which distro this week'];
    lines text[] := ARRAY['the curve is too steep past 70', 'left it overnight and it held', 'same bench, quieter now', 'swapped the pad and it is quiet'];
    hash bytea := decode(repeat('ab', 32), 'hex');
BEGIN
    SELECT id INTO seed_id FROM users WHERE name = 'seed';
    IF seed_id IS NULL THEN
        INSERT INTO users (name, password_hash) VALUES ('seed', 'seed') RETURNING id INTO seed_id;
    END IF;
    INSERT INTO groups (name, badge, color) VALUES ('seed', 'SEED', '#5865f2') ON CONFLICT (name) DO NOTHING;
    INSERT INTO memberships (name, group_name, user_id, owner, is_primary)
    VALUES ('seed', 'seed', seed_id, true, true)
    ON CONFLICT (name, group_name) DO NOTHING;
    FOR b IN SELECT id, slug, bump_limit, auto_archive FROM boards WHERE archived_at IS NULL LOOP
        FOR n IN 1..4 LOOP
            t_id := gen_random_uuid();
            img := gen_random_uuid();
            stem := trim(both '-' from left(trim(both '-' from regexp_replace(lower(subjects[n]), '[^a-z0-9]+', '-', 'g')), 40));
            IF stem = '' THEN
                stem := 'thread';
            END IF;
            suffix := '';
            FOR i IN 1..6 LOOP
                suffix := suffix || substr('0123456789abcdefghijklmnopqrstuvwxyz', 1 + floor(random() * 36)::int, 1);
            END LOOP;
            INSERT INTO chat_images (id, mime, sha256, nsfw, graphic, moderated, width, height, intended_kind, posted_kind, posted_channel, posted_at, claim_poster_hash, claim_expires_at)
            VALUES (img, 'image/webp', md5(img::text), false, false, true, 320, 180, 'board', 'public', b.slug, now(), hash, now() + interval '30 minutes');
            INSERT INTO board_threads (id, board_id, slug, subject, author_id, poster_hash, bump_limit, auto_archive, op_excerpt, thumb_image_id, image_count)
            VALUES (t_id, b.id, stem || '-' || suffix, subjects[n], CASE WHEN n % 2 = 0 THEN seed_id ELSE NULL END, hash, b.bump_limit, b.auto_archive, lines[1], img, CASE WHEN n % 2 = 0 THEN 2 ELSE 1 END);
            INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES (t_id, hash, substr(md5(t_id::text), 1, 16));
            INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, is_op, body, image_id, as_account)
            VALUES (t_id, CASE WHEN n % 2 = 0 THEN seed_id ELSE NULL END, hash, substr(md5(t_id::text), 1, 16), true, lines[1], img, n % 2 = 0)
            RETURNING id, public_id INTO post_id, opener;
            INSERT INTO board_post_images (post_id, image_id, position) VALUES (post_id, img, 0);
            IF n % 2 = 0 THEN
                img2 := gen_random_uuid();
                INSERT INTO chat_images (id, mime, sha256, nsfw, graphic, moderated, width, height, intended_kind, posted_kind, posted_channel, posted_at, claim_poster_hash, claim_expires_at)
                VALUES (img2, 'image/webp', md5(img2::text), false, false, true, 640, 640, 'board', 'public', b.slug, now(), hash, now() + interval '30 minutes');
                INSERT INTO board_post_images (post_id, image_id, position) VALUES (post_id, img2, 1);
            END IF;
            UPDATE board_threads SET last_public_id = opener WHERE id = t_id;
            FOR r IN 1..3 LOOP
                voice := NULL;
                IF r = 3 THEN
                    voice := gen_random_uuid();
                    INSERT INTO chat_audio (id, mime, bytes, duration_ms, intended_kind, posted_kind, posted_channel, posted_at, claim_poster_hash, claim_expires_at, peaks)
                    VALUES (voice, 'audio/ogg', 1200, 1800, 'board', 'public', b.slug, now(), hash, now() + interval '30 minutes', ARRAY[20, 60, 40]::smallint[]);
                END IF;
                INSERT INTO board_posts (thread_id, author_id, poster_hash, anon, is_op, body, audio_id, as_account, reply_to)
                VALUES (
                    t_id,
                    CASE WHEN r = 2 THEN seed_id ELSE NULL END,
                    hash,
                    substr(md5(t_id::text), 1, 16),
                    false,
                    lines[r + 1],
                    voice,
                    r = 2,
                    CASE WHEN r = 3 THEN opener ELSE NULL END
                );
            END LOOP;
            UPDATE board_threads SET reply_count = 3, last_public_id = (SELECT max(public_id) FROM board_posts WHERE thread_id = t_id) WHERE id = t_id;
        END LOOP;
    END LOOP;
END $$;
