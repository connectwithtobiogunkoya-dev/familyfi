-- FamilyFi: Add a pot, and the members' family roles
--
-- What this file does:
--   * create_pot: any member adds a pot to their own household. The
--     database finds the household from the person, checks the name, keeps
--     the household to the most pots the app allows (6, counting Rent,
--     School fees and Groceries), and gives the new pot a 10-digit test
--     account number like the others.
--   * get_household_members also gives each member's family role
--     (husband or wife), for the Household section on Profile. Its other
--     keys are unchanged, so the app already running keeps working.
--
-- It moves no money and changes no balance. A new pot starts at N0.00,
-- because a balance is only ever the sum of its ledger entries. Move
-- money, Send and reconciliation find pots by their kind ('pot'), never by
-- name or count, so a new pot works with them unchanged.
--
-- Rights are set in 20261214180100_add_a_pot_grants.sql.


-- ---------------------------------------------------------------------
-- create_pot
-- ---------------------------------------------------------------------
--
-- create_pot(p_customer_id, p_name, p_max_pots) answers one of:
--   {"status": "added"}       the pot was made
--   {"status": "limit"}       the household already has p_max_pots pots
--   {"status": "name_taken"}  an account in the household already has
--                             that name, ignoring capitals
-- and refuses with:
--   bad_request:      no person, or a limit outside 3 to 20
--   pot_name_invalid: the name is not 1 to 24 letters A to Z, digits and
--                     spaces once trimmed
--   not_member:       the person is in no household
--
-- The name is trimmed and runs of spaces become one, so "  School   run "
-- is saved as "School run". It is compared with every account in the
-- household, not only pots, so no pot can share a name with the Family
-- Wallet, Payments out or the hidden bank account.
--
-- Two locks, always in this order:
--   1. the household's own lock (42076 and the household id), so two
--      members adding a pot at the same instant cannot both pass the
--      count or the name check;
--   2. the account-number lock (4207100), the same one sign-up and Join
--      hold while they pick numbers, so no two accounts can pick the same
--      number at the same moment. Join also takes a household lock before
--      this one, so the order is the same everywhere.
create function public.create_pot(
  p_customer_id uuid,
  p_name text,
  p_max_pots integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_household_id uuid;
  v_count integer;
  v_account_id uuid;
begin
  if p_customer_id is null or p_max_pots is null or p_max_pots < 3 or p_max_pots > 20 then
    raise exception 'bad_request: A pot value is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  v_name := regexp_replace(btrim(coalesce(p_name, ''), ' '), ' {2,}', ' ', 'g');
  if v_name !~ '^[A-Za-z0-9 ]{1,24}$' then
    raise exception 'pot_name_invalid: A pot name is 1 to 24 letters, digits and spaces.'
      using errcode = 'invalid_parameter_value';
  end if;

  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    raise exception 'not_member: This person is not in a household.'
      using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(42076, hashtext(v_household_id::text));

  select count(*) into v_count
  from public.accounts a
  where a.household_id = v_household_id
    and a.kind = 'pot';
  if v_count >= p_max_pots then
    return jsonb_build_object('status', 'limit');
  end if;

  if exists (
    select 1 from public.accounts a
    where a.household_id = v_household_id
      and lower(a.name) = lower(v_name)
  ) then
    return jsonb_build_object('status', 'name_taken');
  end if;

  perform pg_advisory_xact_lock(4207100);

  insert into public.accounts (household_id, name, kind)
  values (v_household_id, v_name, 'pot')
  returning id into v_account_id;

  insert into public.account_numbers (account_id, account_number)
  values (v_account_id, public.new_account_number());

  return jsonb_build_object('status', 'added');
end;
$$;


-- ---------------------------------------------------------------------
-- get_household_members, with the family role
-- ---------------------------------------------------------------------
--
-- The same as in 20261127130000_invite_functions.sql, with one more key:
--   [{"full_name": "...", "member_role": "owner", "family_role": "wife",
--     "is_you": true}, ...]
-- Names and roles only: never a phone, NIN, BVN, date of birth, access
-- code or any id. "create or replace" keeps the rights it already has.
create or replace function public.get_household_members(p_customer_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_household_id uuid;
begin
  if p_customer_id is null then
    return null;
  end if;

  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    return null;
  end if;

  return (
    select jsonb_agg(
             jsonb_build_object(
               'full_name', c.full_name,
               'member_role', m.member_role,
               'family_role', c.role,
               'is_you', m.customer_id = p_customer_id
             )
             order by (m.member_role <> 'owner'), m.joined_at
           )
    from public.household_members m
    join public.customers c on c.id = m.customer_id
    where m.household_id = v_household_id
  );
end;
$$;
