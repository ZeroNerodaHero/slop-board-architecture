CREATE TABLE public.site_news_images (
    image_id uuid PRIMARY KEY REFERENCES public.chat_images(id) ON DELETE CASCADE,
    news_id uuid REFERENCES public.site_news(id) ON DELETE SET NULL,
    position smallint DEFAULT 0 NOT NULL CHECK (position >= 0 AND position < 10)
);
CREATE INDEX site_news_images_news_idx ON public.site_news_images USING btree (news_id, position);
