CREATE INDEX board_anon_requests_from_user_idx ON public.board_anon_requests USING btree (from_user, created_at DESC) WHERE (from_user IS NOT NULL);

CREATE INDEX board_anon_requests_to_user_idx ON public.board_anon_requests USING btree (to_user, created_at DESC) WHERE (to_user IS NOT NULL);

CREATE INDEX notifications_friend_ask_idx ON public.notifications USING btree (text) WHERE (kind = 'friend_ask'::text);

CREATE INDEX voice_sessions_channel_idx ON public.voice_sessions USING btree (server, channel);
