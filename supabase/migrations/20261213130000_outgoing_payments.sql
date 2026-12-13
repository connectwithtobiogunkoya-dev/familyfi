-- FamilyFi: the outgoing_payments table (Tier 2, migration 3)
--
-- One row for every payment sent out of FamilyFi: who sent it, what it
-- was for, and the payee's simulated bank details. The money itself is in
-- the ledger: each row names the one transaction that moved it (from a
-- wallet or pot into the household's Payments out account). Rows are
-- written only by send_payment_by (the next migration), in the same save
-- as that transaction.
--
-- It needs every earlier migration to have been run first, including
-- 20261213120000_payments_out_account.sql. It runs in an ordinary
-- Postgres: no extensions are used. Who may read it is set in
-- 20261213130100_outgoing_payments_grants.sql (Supabase only).
--
-- THE COLUMNS
--   id              the row's own id
--   transaction_id  the ledger transaction that moved the money; one row
--                   per transaction, and it must exist
--   household_id    the household that sent it
--   created_by      the member who sent it
--   purpose         rent, school_fees, groceries, utility or giving
--   bank            one of the six simulated test banks, by id
--   account_number  the payee's 10-digit TEST account number: it must
--                   start with 000, so a real account number can never be
--                   stored (no real NUBAN starts 000 for these banks)
--   account_name    the payee's name as typed, 1 to 60 characters
--   narration       an optional note, 0 to 40 letters, digits, spaces
--                   and . , -
--   amount_kobo     what was sent, whole kobo, more than zero
--   created_at      when it was saved
--
-- Nothing here is ever edited or deleted.


-- ---------------------------------------------------------------------
-- THE TABLE
-- ---------------------------------------------------------------------

create table public.outgoing_payments (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions (id),
  household_id uuid not null references public.households (id),
  created_by uuid not null references public.customers (id),
  purpose text not null,
  bank text not null,
  account_number text not null,
  account_name text not null,
  narration text not null default '',
  amount_kobo bigint not null,
  created_at timestamptz not null default now(),

  -- Rule: one row per ledger transaction.
  constraint outgoing_payments_transaction_unique
    unique (transaction_id),

  -- Rule: the purpose is one of the five, nothing else.
  constraint outgoing_payments_purpose_allowed
    check (purpose in ('rent', 'school_fees', 'groceries', 'utility', 'giving')),

  -- Rule: the bank is one of the six simulated test banks.
  constraint outgoing_payments_bank_allowed
    check (bank in ('harmattan', 'savannah', 'lagoon', 'baobab', 'kola', 'delta_mutual')),

  -- Rule: a 10-digit test account number starting with 000.
  constraint outgoing_payments_account_number_is_test_number
    check (account_number ~ '^000[0-9]{7}$'),

  -- Rule: a name of 1 to 60 characters, with no spaces at either end and
  -- no control characters.
  constraint outgoing_payments_account_name_shape
    check (
      account_name = btrim(account_name)
      and char_length(account_name) between 1 and 60
      and account_name !~ '[[:cntrl:]]'
    ),

  -- Rule: an optional note of up to 40 letters, digits, spaces and . , -
  constraint outgoing_payments_narration_shape
    check (char_length(narration) <= 40 and narration ~ '^[A-Za-z0-9 .,-]*$'),

  -- Rule: money is sent in whole kobo, more than zero.
  constraint outgoing_payments_amount_positive
    check (amount_kobo > 0)
);

-- Lookup aids for the daily limits (per household, newest first).
create index outgoing_payments_household_created_idx
  on public.outgoing_payments (household_id, created_at desc);


-- ---------------------------------------------------------------------
-- RULES CHECKED WHEN A ROW IS ADDED
-- ---------------------------------------------------------------------

-- Rule: the row must match its transaction. The transaction belongs to
-- the same household, was made by the same member, and that member
-- belongs to the household. "security definer" lets the check always see
-- the rows it needs, whoever adds the row.
create function public.outgoing_payment_matches_transaction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household uuid;
  v_created_by uuid;
begin
  select t.household_id, t.created_by into v_household, v_created_by
  from public.transactions t
  where t.id = new.transaction_id;

  if not found then
    raise exception
      'Outgoing payment: transaction % does not exist.', new.transaction_id
      using errcode = 'foreign_key_violation';
  end if;

  if v_household is distinct from new.household_id then
    raise exception
      'Outgoing payment for transaction %: the transaction belongs to another household.', new.transaction_id
      using errcode = 'check_violation';
  end if;

  if v_created_by is distinct from new.created_by then
    raise exception
      'Outgoing payment for transaction %: the transaction was made by someone else.', new.transaction_id
      using errcode = 'check_violation';
  end if;

  if not exists (
    select 1 from public.household_members m
    where m.household_id = new.household_id and m.customer_id = new.created_by
  ) then
    raise exception
      'Outgoing payment for transaction %: the sender is not a member of the household.', new.transaction_id
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;

create trigger outgoing_payments_matches_transaction
  before insert on public.outgoing_payments
  for each row
  execute function public.outgoing_payment_matches_transaction();

-- Rule: a row can never be edited or deleted, and the table can never be
-- emptied.
create trigger outgoing_payments_no_update_or_delete
  before update or delete on public.outgoing_payments
  for each row
  execute function public.row_change_is_not_allowed();

create trigger outgoing_payments_no_truncate
  before truncate on public.outgoing_payments
  for each statement
  execute function public.row_change_is_not_allowed();
