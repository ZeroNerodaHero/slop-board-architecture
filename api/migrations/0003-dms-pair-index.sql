CREATE INDEX dms_pair_idx ON public.dms USING btree (from_id, to_id, id DESC);
