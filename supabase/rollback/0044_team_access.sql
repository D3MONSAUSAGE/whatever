-- Rollback for 0044_team_access.sql. Restores the 0001 ensure_account and drops only what 0044 added.
-- The app keeps working without these tables: every signed-in user acts as the owner of their own business
-- (lib/server/auth.ts falls back while account_members is missing). Teammates lose access to businesses they
-- were invited into until 0044 is re-applied (memberships and invites are deleted by this rollback).
begin;

create or replace function public.ensure_account(p_user_id uuid, p_name text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare v_id uuid;
begin
  select id into v_id from public.accounts where owner_user_id = p_user_id;
  if found then return v_id; end if;

  insert into public.accounts (name, owner_user_id) values (p_name, p_user_id)
  on conflict (owner_user_id) do nothing
  returning id into v_id;

  if v_id is null then  -- created concurrently
    select id into v_id from public.accounts where owner_user_id = p_user_id;
    return v_id;
  end if;

  insert into public.locations (account_id, name) values (v_id, 'Main location');
  return v_id;
end $$;

revoke execute on function public.ensure_account(uuid, text) from public, anon, authenticated;
grant execute on function public.ensure_account(uuid, text) to service_role;

drop table if exists public.account_invites;
drop table if exists public.account_members;

commit;
