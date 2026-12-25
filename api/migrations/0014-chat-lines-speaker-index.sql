CREATE INDEX chat_lines_speaker_idx ON public.chat_lines USING btree (lower(speaker), channel, at, seq);
