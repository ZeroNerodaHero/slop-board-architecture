CREATE INDEX IF NOT EXISTS chat_images_unposted_idx ON chat_images (created_at) WHERE posted_at IS NULL;
CREATE INDEX IF NOT EXISTS chat_videos_unposted_idx ON chat_videos (created_at) WHERE posted_at IS NULL;
CREATE INDEX IF NOT EXISTS chat_audio_unposted_idx ON chat_audio (created_at) WHERE posted_at IS NULL;
CREATE INDEX IF NOT EXISTS chat_videos_poster_idx ON chat_videos (poster) WHERE poster IS NOT NULL;
