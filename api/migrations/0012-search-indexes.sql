CREATE INDEX board_threads_subject_trgm_idx ON public.board_threads USING gin (subject public.gin_trgm_ops);

CREATE INDEX board_posts_first_trgm_idx ON public.board_posts USING gin (body public.gin_trgm_ops) WHERE is_op;

CREATE INDEX board_posts_reply_trgm_idx ON public.board_posts USING gin (body public.gin_trgm_ops) WHERE (NOT is_op);

CREATE INDEX groups_words_trgm_idx ON public.groups USING gin ((name || ' ' || COALESCE(slug, '') || ' ' || COALESCE(title, '') || ' #' || COALESCE(lpad(tag::text, 4, '0'), '') || ' ' || badge || ' ' || about) public.gin_trgm_ops);
