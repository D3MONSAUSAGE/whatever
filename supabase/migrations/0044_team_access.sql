-- 0044 (PAN-48 Phase 1): Team Access & Roles. Additive and re-runnable.
--   * account_members: who belongs to which business and with which role (owner | admin | editor | presenter).
--     Every existing account's owner_user_id is backfilled as 'owner'. accounts.owner_user_id is untouched and stays
--     the billing/deletion owner; Phase 1 has exactly one owner per business.
--   * account_invites: pending email invites. Only the SHA-256 of the invite token is stored (token_hash). At most one
--     open invite per (account, email); accepted or revoked rows stay as history.
--   * ensure_account: also records the creator as 'owner' in account_members, and a user who already belongs to a
--     business (invited teammate) resolves to it instead of getting an empty business of their own.
-- RLS on. account_invites is server-only (service role). account_members: a signed-in user may read only their own
-- membership rows. The app keeps working before this migration: lib/server/auth.ts falls back to the old
-- one-account-per-user behaviour (role 'owner') while the table is missing.
-- Rollback: supabase/rollback/0044_team_access.sql.

begin;

create table if not exists public.account_members (
  account_id uuid not null references public.accounts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'editor', 'presenter')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (account_id, user_id)
);
create index if not exists account_members_user_id_idx on public.account_members (user_id);

alter table public.account_members enable row level security;
revoke all on public.account_members from public, anon, authenticated;
grant select, insert, update, delete on public.account_members to service_role;
grant select on public.account_members to authenticated;
drop policy if exists account_members_self_read on public.account_members;
create policy account_members_self_read on public.account_members
  for select to authenticated using (user_id = auth.uid());

create table if not exists public.account_invites (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  email text not null check (char_length(email) between 3 and 320),
  role text not null check (role in ('admin', 'editor', 'presenter')),
  token_hash text not null unique,
  invited_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists account_invites_open_email_idx
  on public.account_invites (account_id, lower(email))
  where accepted_at is null and revoked_at is null;
create index if not exists account_invites_account_idx on public.account_invites (account_id);

alter table public.account_invites enable row level security;
revoke all on public.account_invites from public, anon, authenticated;
grant select, insert, update, delete on public.account_invites to service_role;

-- Every existing business owner becomes its 'owner' member.
insert into public.account_members (account_id, user_id, role, created_at)
select a.id, a.owner_user_id, 'owner', a.created_at
from public.accounts a
on conflict do nothing;

create or replace function public.ensure_account(p_user_id uuid, p_name text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare v_id uuid;
begin
  select id into v_id from public.accounts where owner_user_id = p_user_id;
  if found then
    insert into public.account_members (account_id, user_id, role) values (v_id, p_user_id, 'owner')
    on conflict do nothing;
    return v_id;
  end if;

  -- An invited teammate already belongs to a business: never create an empty one for them.
  select account_id into v_id from public.account_members
  where user_id = p_user_id
  order by (role = 'owner') desc, created_at asc
  limit 1;
  if found then return v_id; end if;

  insert into public.accounts (name, owner_user_id) values (p_name, p_user_id)
  on conflict (owner_user_id) do nothing
  returning id into v_id;

  if v_id is null then  -- created concurrently
    select id into v_id from public.accounts where owner_user_id = p_user_id;
    insert into public.account_members (account_id, user_id, role) values (v_id, p_user_id, 'owner')
    on conflict do nothing;
    return v_id;
  end if;

  insert into public.locations (account_id, name) values (v_id, 'Main location');
  insert into public.account_members (account_id, user_id, role) values (v_id, p_user_id, 'owner')
  on conflict do nothing;
  return v_id;
end $$;

revoke execute on function public.ensure_account(uuid, text) from public, anon, authenticated;
grant execute on function public.ensure_account(uuid, text) to service_role;

commit;
