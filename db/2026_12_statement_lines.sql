-- Every line of a card statement, kept as read, so the card's spends list
-- shows the whole statement and not only the lines that became expenses.
-- A line may point at the expense it was imported as. Loans hold one row per
-- EMI loan: the name and the latest figures the statements gave for it.
-- Backfills a line for each expense already imported from a statement.

create table if not exists public.statement_lines (
  id               serial primary key,
  statement_id     integer not null references public.card_statements(id) on delete cascade,
  card_id          text not null references public.cards(id) on delete cascade,
  owner_email      text not null,
  position         integer not null default 0,
  kind             text not null,
  date             date not null,
  description      text not null,
  amount           double precision not null,
  credit           boolean not null default false,
  parts            jsonb not null default '[]',
  foreign_info     jsonb,
  instalment       text,
  loan_key         text,
  loan_last4       text,
  instalment_no    integer,
  category         text not null default '',
  import_key       text,
  untraced_ref_key text,
  expense_id       integer references public.expenses(id) on delete set null,
  linked           boolean not null default false,
  not_mine_for     text,
  created_at       timestamptz not null default now()
);
alter table public.statement_lines enable row level security;
create index if not exists statement_lines_owner_date_idx on public.statement_lines (owner_email, date);
create index if not exists statement_lines_card_date_idx on public.statement_lines (card_id, date);
create index if not exists statement_lines_statement_idx on public.statement_lines (statement_id);
-- Not unique: expenses imported before this change may already share a key.
create index if not exists statement_lines_card_key_idx on public.statement_lines (card_id, import_key);
create unique index if not exists statement_lines_expense_key on public.statement_lines (expense_id) where expense_id is not null;

create table if not exists public.loans (
  id                    serial primary key,
  owner_email           text not null,
  loan_key              text not null,
  name                  text not null,
  loan_last4            text,
  card_id               text references public.cards(id) on delete set null,
  type                  text,
  booked_on             date,
  amount                double precision,
  tenure_months         integer,
  rate_pct              double precision,
  principal_outstanding double precision,
  remaining_months      integer,
  updated_at            timestamptz not null default now(),
  constraint loans_owner_loan_key unique (owner_email, loan_key)
);
alter table public.loans enable row level security;

-- Backfill: one domestic line for each expense imported from a statement.
insert into public.statement_lines (statement_id, card_id, owner_email, kind, date, description, amount, category, import_key, expense_id)
select e.statement_id, s.card_id, c.owner_email, 'domestic', e.date, e.item, e.amount, e.category, e.import_key, e.id
from public.expenses e
join public.card_statements s on s.id = e.statement_id
join public.cards c on c.id = s.card_id
where not exists (select 1 from public.statement_lines l where l.expense_id = e.id);

-- Backfill: one loan for each loan the instalments already mention.
insert into public.loans (owner_email, loan_key, name, loan_last4, card_id)
select distinct on (owner_email, loan_key) owner_email, loan_key, 'Loan ••' || coalesce(loan_last4, '?'), loan_last4, card_id
from public.emi_instalments order by owner_email, loan_key, date desc
on conflict (owner_email, loan_key) do nothing;
