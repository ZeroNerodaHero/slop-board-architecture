CREATE TABLE public.board_anon_request_posts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL REFERENCES public.board_anon_requests(id) ON DELETE CASCADE,
    thread_id uuid NOT NULL REFERENCES public.board_threads(id) ON DELETE RESTRICT,
    to_public_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    UNIQUE (request_id, to_public_id)
);
