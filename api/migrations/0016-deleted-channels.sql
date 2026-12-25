CREATE TABLE public.deleted_channels (
    server text NOT NULL,
    lines_key text NOT NULL,
    had_roles boolean NOT NULL,
    deleted_at timestamp with time zone DEFAULT now() NOT NULL,
    PRIMARY KEY (server, lines_key)
);
