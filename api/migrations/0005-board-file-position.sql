ALTER TABLE public.board_post_files ADD COLUMN "position" smallint CHECK ((("position" >= 0) AND ("position" < 10)));
