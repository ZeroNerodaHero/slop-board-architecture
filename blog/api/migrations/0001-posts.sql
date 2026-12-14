CREATE TABLE IF NOT EXISTS blog_posts (
    id UUID PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    body_md TEXT NOT NULL DEFAULT '',
    body_html TEXT NOT NULL DEFAULT '',
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    author TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS blog_posts_published_at ON blog_posts (published_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS blog_posts_updated_at ON blog_posts (updated_at DESC);

CREATE TABLE IF NOT EXISTS blog_schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);