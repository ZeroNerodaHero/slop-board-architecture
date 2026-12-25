ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS about_stamp text,
    ADD COLUMN IF NOT EXISTS about_stamp_of text,
    ADD COLUMN IF NOT EXISTS about_stamp_at timestamp with time zone;
