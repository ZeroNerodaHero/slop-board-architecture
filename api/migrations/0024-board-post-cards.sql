CREATE TABLE public.board_post_cards (
    post_id uuid NOT NULL,
    part text NOT NULL,
    card jsonb,
    image_id uuid,
    hidden boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    PRIMARY KEY (post_id, part)
);
CREATE INDEX board_post_cards_image_idx ON public.board_post_cards USING btree (image_id) WHERE (image_id IS NOT NULL);
