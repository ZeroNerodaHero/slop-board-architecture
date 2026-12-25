CREATE INDEX notifications_channel_idx ON public.notifications USING btree (channel) WHERE (channel IS NOT NULL);
