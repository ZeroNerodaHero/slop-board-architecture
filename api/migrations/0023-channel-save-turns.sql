ALTER TABLE public.channels ADD COLUMN save_turns jsonb DEFAULT '{}'::jsonb NOT NULL;
