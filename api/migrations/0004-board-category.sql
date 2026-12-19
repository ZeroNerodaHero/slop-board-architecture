ALTER TABLE public.boards ADD COLUMN category text DEFAULT ''::text NOT NULL;

ALTER TABLE public.boards ADD CONSTRAINT boards_category_ok CHECK ((char_length(category) <= 32));

UPDATE public.boards SET category = 'japanese culture' WHERE slug = 'anime' AND category = '';
UPDATE public.boards SET category = 'video games' WHERE slug = 'games' AND category = '';
UPDATE public.boards SET category = 'interests' WHERE slug IN ('tech', 'auto', 'music') AND category = '';
UPDATE public.boards SET category = 'other' WHERE slug = 'soc' AND category = '';
UPDATE public.boards SET category = 'misc' WHERE slug IN ('meta', 'random') AND category = '';
