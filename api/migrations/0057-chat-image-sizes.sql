ALTER TABLE chat_images ADD COLUMN IF NOT EXISTS width integer CHECK (width IS NULL OR width > 0);
ALTER TABLE chat_images ADD COLUMN IF NOT EXISTS height integer CHECK (height IS NULL OR height > 0);
