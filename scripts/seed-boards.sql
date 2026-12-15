DO $$
DECLARE
    b record;
    t_id uuid;
    img uuid;
    opener bigint;
    n int;
    r int;
    i int;
    stem text;
    suffix text;
    subjects text[] := ARRAY['fan curve on the bench', 'fan curve on the bench', 'rain on the glass', 'which distro this week'];
    lines text[] := ARRAY['the curve is too steep past 70', 'left it overnight and it held', 'see >>1', 'swapped the pad and it is quiet'];
    hash bytea := decode(repeat('ab', 32), 'hex');
BEGIN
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
            INSERT INTO chat_images (id, mime, sha256, nsfw, graphic, moderated, width, height, intended_kind, posted_kind, posted_room, posted_at, claim_poster_hash, claim_expires_at)
            VALUES (img, 'image/webp', md5(img::text), false, false, true, 320, 180, 'board', 'stream', b.slug, now(), hash, now() + interval '30 minutes');
            INSERT INTO board_threads (id, board_id, slug, subject, poster_hash, bump_limit, auto_archive, op_excerpt, thumb_image_id, image_count)
            VALUES (t_id, b.id, stem || '-' || suffix, subjects[n], hash, b.bump_limit, b.auto_archive, lines[1], img, 1);
            INSERT INTO board_anons (thread_id, poster_hash, anon) VALUES (t_id, hash, substr(md5(t_id::text), 1, 16));
            INSERT INTO board_posts (thread_id, poster_hash, anon, is_op, body, image_id)
            VALUES (t_id, hash, substr(md5(t_id::text), 1, 16), true, lines[1], img)
            RETURNING public_id INTO opener;
            UPDATE board_threads SET last_public_id = opener WHERE id = t_id;
            FOR r IN 1..3 LOOP
                INSERT INTO board_posts (thread_id, poster_hash, anon, is_op, body)
                VALUES (t_id, hash, substr(md5(t_id::text), 1, 16), false, lines[r + 1]);
            END LOOP;
            UPDATE board_threads SET reply_count = 3, last_public_id = (SELECT max(public_id) FROM board_posts WHERE thread_id = t_id) WHERE id = t_id;
        END LOOP;
    END LOOP;
END $$;
