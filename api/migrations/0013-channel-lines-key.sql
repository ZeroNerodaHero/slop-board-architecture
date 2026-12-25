ALTER TABLE public.channels ADD COLUMN lines_key text;

CREATE UNIQUE INDEX channels_lines_key_idx ON public.channels USING btree ((COALESCE(lines_key, ((server || '/'::text) || name))));
