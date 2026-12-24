create table if not exists public.domino_rooms (
  id text primary key check (id ~ '^[A-Z0-9]{6}$'),
  state jsonb not null,
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '12 hours')
);
create index if not exists domino_rooms_expires_at_idx on public.domino_rooms (expires_at);
alter table public.domino_rooms enable row level security;
revoke all on table public.domino_rooms from anon, authenticated;
grant all on table public.domino_rooms to service_role;
