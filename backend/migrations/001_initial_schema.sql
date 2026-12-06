create extension if not exists pgcrypto;

create table if not exists public.guest_sessions (
    id uuid primary key default gen_random_uuid(),
    token_hash text not null unique,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null
);

create table if not exists public.api_analyses (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.guest_sessions(id) on delete cascade,
    type text not null check (type in ('json', 'http_status', 'api_response')),
    input_data text not null,
    result jsonb not null,
    created_at timestamptz not null default now()
);

create index if not exists api_analyses_session_created_idx
    on public.api_analyses (session_id, created_at desc);

alter table public.guest_sessions enable row level security;
alter table public.api_analyses enable row level security;

grant all privileges on table public.guest_sessions to service_role;
grant all privileges on table public.api_analyses to service_role;

-- No public policies are created. The backend uses the Supabase Service Role Key.
