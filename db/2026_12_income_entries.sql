-- Income that came in during one month: that month's own regular amount, or
-- an extra such as interest or a gift. user_email holds the user id.
create table if not exists public.income_entries (
  id         serial primary key,
  user_email text not null,
  month      text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  kind       text not null check (kind in ('regular','bonus','interest','gift','returns','other')),
  amount     double precision not null check (amount >= 0 and (kind = 'regular' or amount > 0)),
  note       text check (note is null or char_length(note) <= 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.income_entries enable row level security;
create index if not exists income_entries_user_month_idx on public.income_entries (user_email, month);
create unique index if not exists income_entries_regular_key on public.income_entries (user_email, month) where kind = 'regular';

-- The last month the "anything extra?" question was answered for, YYYY-MM.
alter table public.app_users add column if not exists extra_income_asked text;
