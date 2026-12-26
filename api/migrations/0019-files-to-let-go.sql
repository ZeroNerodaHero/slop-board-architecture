CREATE TABLE public.files_to_let_go (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind text NOT NULL CHECK (kind = ANY (ARRAY['image'::text, 'video'::text, 'audio'::text])),
    file uuid NOT NULL,
    removed_by uuid,
    noted_at timestamp with time zone DEFAULT now() NOT NULL,
    asked_at timestamp with time zone DEFAULT now() NOT NULL
);
