CREATE INDEX board_anon_requests_from_idx ON public.board_anon_requests USING btree (from_hash, created_at DESC);

CREATE INDEX board_anon_requests_to_idx ON public.board_anon_requests USING btree (to_hash, created_at DESC);

CREATE INDEX board_anon_members_poster_idx ON public.board_anon_members USING btree (poster_hash);

CREATE INDEX shield_blobs_orphan_idx ON public.shield_blobs USING btree (posted_at) WHERE ((posted_at IS NOT NULL) AND (dm_id IS NULL) AND (line_id IS NULL));

CREATE INDEX shield_blobs_created_by_idx ON public.shield_blobs USING btree (created_by) WHERE (created_by IS NOT NULL);

CREATE INDEX shield_blobs_place_group_idx ON public.shield_blobs USING btree (place_group) WHERE (place_group IS NOT NULL);

CREATE INDEX shield_blobs_place_dm_a_idx ON public.shield_blobs USING btree (place_dm_a) WHERE (place_dm_a IS NOT NULL);

CREATE INDEX shield_blobs_place_dm_b_idx ON public.shield_blobs USING btree (place_dm_b) WHERE (place_dm_b IS NOT NULL);

CREATE INDEX notifications_actor_idx ON public.notifications USING btree (actor_id);

CREATE INDEX chat_reactions_user_idx ON public.chat_reactions USING btree (user_id);

CREATE INDEX dm_reactions_user_idx ON public.dm_reactions USING btree (user_id);

CREATE INDEX sealed_line_reactions_user_idx ON public.sealed_line_reactions USING btree (user_id);

CREATE INDEX chat_images_created_by_idx ON public.chat_images USING btree (created_by) WHERE (created_by IS NOT NULL);

CREATE INDEX chat_videos_created_by_idx ON public.chat_videos USING btree (created_by) WHERE (created_by IS NOT NULL);

CREATE INDEX chat_audio_created_by_idx ON public.chat_audio USING btree (created_by) WHERE (created_by IS NOT NULL);

CREATE INDEX board_post_files_created_by_idx ON public.board_post_files USING btree (created_by) WHERE (created_by IS NOT NULL);

CREATE INDEX board_post_files_poster_idx ON public.board_post_files USING btree (poster) WHERE (poster IS NOT NULL);
