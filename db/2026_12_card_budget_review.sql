-- A card's spending budget from one statement period on. The budget for a
-- period is the latest row on or before it; the first also covers earlier ones.
create table if not exists public.card_budgets (
  id               serial primary key,
  card_id          text not null references public.cards(id) on delete cascade,
  effective_period text not null check (effective_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount           double precision not null check (amount > 0),
  updated_at       timestamptz not null default now(),
  constraint card_budgets_card_period_key unique (card_id, effective_period)
);
alter table public.card_budgets enable row level security;

-- One row per due-date reminder sent, so the daily job never sends twice.
create table if not exists public.due_reminders (
  id           serial primary key,
  statement_id integer not null references public.card_statements(id) on delete cascade,
  sent_at      timestamptz not null default now(),
  constraint due_reminders_statement_key unique (statement_id)
);
alter table public.due_reminders enable row level security;

-- Due-date reminders on or off for the account. On by default.
alter table public.app_users add column if not exists card_due_reminders boolean not null default true;

-- A notification may belong to no group and have no actor (card reminders).
alter table public.notifications alter column group_id drop not null;
alter table public.notifications alter column actor_email drop not null;
