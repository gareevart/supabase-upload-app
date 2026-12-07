-- Separate personal provider credentials from the hashed keys used to access Gareev.
create table if not exists public.user_openai_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_key text not null check (length(encrypted_key) between 40 and 1024),
  key_suffix text not null check (key_suffix ~ '^[A-Za-z0-9_-]{4}$'),
  verified boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.user_openai_keys enable row level security;
revoke all on table public.user_openai_keys from public, anon, authenticated;
grant select, insert, update, delete on table public.user_openai_keys to service_role;
