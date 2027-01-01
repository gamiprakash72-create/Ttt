-- Personal Finance Tracker - migration 005: Email + Password authentication only.
-- Run in the Supabase SQL editor on a project created by an EARLIER release (owner-only login, or the mobile-number login of migrations 003/004).
-- Safe to run more than once. It NEVER deletes or rewrites rows of public.pft_records (the financial data) and never touches auth.users rows by itself.
-- BACK UP FIRST (app: Settings > Download backup).
--
-- What it does
--  1. Row Level Security on public.pft_records becomes PER USER (user_id = auth.uid()). The earlier "single owner" gate is no longer used.
--     (public.pft_owner / pft_is_owner() are left in place, unused, so nothing is lost and the change can be reverted.)
--  2. Removes everything that belonged to the mobile-number login: the recovery-code functions and tables, the mobile -> e-mail mapping and its
--     config table, the mobile link helpers and the optional "block extra users" trigger (it would stop new e-mail sign-ups).
--  3. Adds ONE admin helper, pft_change_login_email(old, new), to move an EXISTING account (same user id, same password, same data) from its old
--     sign-in name (for mobile accounts: the internal <digits>@<domain> address) to a REAL e-mail address, so it can use "Forgot password" e-mails.
--     Run it yourself in the SQL editor, e.g.   select public.pft_change_login_email('919876543210@your-old-domain.example', 'you@gmail.com');
--     It is not callable through the API (no grant to anon / authenticated).

-- 1) per-user Row Level Security --------------------------------------------------------------------------------------------------------
alter table public.pft_records enable row level security;
alter table public.pft_records force row level security;
drop policy if exists pft_sel on public.pft_records; drop policy if exists pft_ins on public.pft_records;
drop policy if exists pft_upd on public.pft_records; drop policy if exists pft_del on public.pft_records;
create policy pft_sel on public.pft_records for select to authenticated using (user_id = auth.uid());
create policy pft_ins on public.pft_records for insert to authenticated with check (user_id = auth.uid());
create policy pft_upd on public.pft_records for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy pft_del on public.pft_records for delete to authenticated using (user_id = auth.uid());
revoke all on public.pft_records from anon;
grant select, insert, update, delete on public.pft_records to authenticated;

-- 2) admin helper: change the sign-in e-mail of an existing account in place -----------------------------------------------------------
create or replace function public.pft_change_login_email(p_old text, p_new text) returns text
language plpgsql volatile security definer set search_path = public, auth, pg_temp as $$
declare uid uuid; o text := lower(trim(coalesce(p_old, ''))); n text := lower(trim(coalesce(p_new, '')));
begin
  if n !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' then raise exception 'not a valid e-mail address: %', p_new; end if;
  select u.id into uid from auth.users u where lower(u.email) = o limit 1;
  if uid is null then raise exception 'no account with the sign-in name %', p_old; end if;
  if o = n then return 'already ' || n; end if;
  if exists (select 1 from auth.users x where lower(x.email) = n) then raise exception 'the e-mail % already belongs to another account', p_new; end if;
  update auth.users
     set email = n, email_confirmed_at = coalesce(email_confirmed_at, now()),
         raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('pft_previous_email', o),
         updated_at = now()
   where id = uid;
  -- GoTrue keeps a second copy of the address on the account's "email" identity row; keep both in step
  if to_regclass('auth.identities') is not null then
    update auth.identities set identity_data = jsonb_set(coalesce(identity_data, '{}'::jsonb), '{email}', to_jsonb(n), true), updated_at = now()
     where user_id = uid and provider = 'email';
  end if;
  return 'account ' || uid::text || ' now signs in with ' || n;
end $$;
revoke all on function public.pft_change_login_email(text, text) from public, anon, authenticated;

-- 3) remove the mobile-number login objects (no financial data is in any of them) -----------------------------------------------------
do $$ begin
  drop trigger if exists pft_block_extra_users on auth.users;
exception when others then
  raise notice 'Could not drop trigger pft_block_extra_users (%). Drop it by hand if registration says sign-ups are closed.', sqlerrm;
end $$;
drop function if exists public.pft_block_extra_users();
drop function if exists public.pft_reset_password(text, text, text);
drop function if exists public.pft_issue_recovery_code();
drop function if exists public.pft_has_recovery();
drop function if exists public.pft_new_code();
drop function if exists public.pft_code_norm(text);
drop function if exists public.pft_link_mobile(text, text);
drop function if exists public.pft_adopt_phone_accounts();
drop function if exists public.pft_unlink_mobile(text);
drop function if exists public.pft_set_mobile_identity(uuid, text);
drop function if exists public.pft_mobile_email(text);
drop function if exists public.pft_norm_mobile(text);
drop table if exists public.pft_recovery_attempts;
drop table if exists public.pft_recovery;
drop table if exists public.pft_auth_config;
