ALTER TABLE public.groups ADD COLUMN save_turns jsonb DEFAULT '{}'::jsonb NOT NULL;
