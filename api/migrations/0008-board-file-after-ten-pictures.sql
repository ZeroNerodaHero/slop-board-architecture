SET LOCAL lock_timeout = '1s';

ALTER TABLE public.board_post_files
    DROP CONSTRAINT IF EXISTS board_post_files_position_check,
    ADD CONSTRAINT board_post_files_position_check CHECK ((("position" >= 0) AND ("position" <= 10)));
