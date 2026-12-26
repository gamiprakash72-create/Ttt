-- Personal Finance Tracker: MOBILE NUMBER + PASSWORD login through Supabase's plain E-MAIL + PASSWORD auth (no SMS, no OTP, no phone provider, no paid service).
-- Safe to run more than once. Run in the Supabase SQL editor AFTER schema.sql and 003_mobile_login.sql. It never deletes or rewrites financial data.
--
-- HOW THE LOGIN WORKS
--   The user types only a mobile number + password. The app turns the canonical number into a deterministic synthetic address  <digits>@<login domain>
--   (js/cloud-core.js mobileEmail) and calls Supabase signUp / signInWithPassword with it. The address is never shown, never typed, and nothing is ever mailed to it
--   ("Confirm email" is OFF). This file holds the SAME mapping inside the database (pft_mobile_email) so the recovery-code reset can find the account.
--   No lookup table of numbers exists and no client-side lookup is used: the mapping is a pure function of the number.
--
-- WHAT THIS FILE CHANGES
--   1. public.pft_auth_config holds the login domain (one row). It MUST equal the domain the app is built with (PFT_MOBILE_EMAIL_DOMAIN, default below).
--      Decide it BEFORE the first account exists; changing it later means re-linking every account.
--   2. pft_reset_password() now finds the account by its synthetic e-mail (003 found it by auth.users.phone). Same inputs, same outputs, same lock-out rules.
--   3. pft_link_mobile(email, mobile)      ONE-TIME admin helper: gives an EXISTING e-mail account its mobile identity IN PLACE (same user id, same password, same data).
--      pft_adopt_phone_accounts()          ONE-TIME admin helper: converts accounts created by the earlier phone-identity build (003) the same way.
--      pft_unlink_mobile(mobile)           ROLLBACK helper: puts the original e-mail back (only for accounts converted from a real e-mail).
--      The original e-mail is kept in auth.users.raw_app_meta_data->'pft_original_email' (app metadata cannot be edited by the user).
--   4. The two internal recovery tables no longer use FORCE row level security: they are owned by the function owner, have no policies and no grants for anon/authenticated,
--      so the API still cannot touch them, but the SECURITY DEFINER functions no longer depend on the owner having BYPASSRLS.
--   Row Level Security on public.pft_records is NOT touched: it stays exactly what 003 set (user_id = auth.uid(), per user). Existing user ids therefore keep seeing their rows.

do $$ begin
  if to_regclass('public.pft_recovery') is null or to_regclass('public.pft_recovery_attempts') is null then
    raise exception 'Run supabase/migrations/003_mobile_login.sql first (it creates the recovery tables and the per-user policies).';
  end if;
end $$;

create extension if not exists pgcrypto with schema extensions;

-- 1) login domain ---------------------------------------------------------------------------------------------------------------------------
create table if not exists public.pft_auth_config (
  key   text primary key,
  value text not null
);
alter table public.pft_auth_config enable row level security;          -- no policies + no grants: unreachable through the API
revoke all on public.pft_auth_config from anon, authenticated;
insert into public.pft_auth_config (key, value) values ('mobile_email_domain', 'fabulous-medovik-a40867.netlify.app')
on conflict (key) do nothing;

-- canonical number: strips punctuation; a bare Indian number (9876543210 / 09876543210) gets 91 in front; anything else is used as given (+countrycode...)
create or replace function public.pft_norm_mobile(p text) returns text
language sql immutable as $$
  select case
           when x.d ~ '^0[6-9][0-9]{9}$' then '91' || substr(x.d, 2)
           when x.d ~ '^[6-9][0-9]{9}$'  then '91' || x.d
           else x.d
         end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x
$$;

-- canonical digits -> internal login e-mail. NULL for anything that is not 8-15 digits not starting with 0.
create or replace function public.pft_mobile_email(p_digits text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare dom text;
begin
  if p_digits is null or p_digits !~ '^[1-9][0-9]{7,14}$' then return null; end if;
  select lower(c.value) into dom from public.pft_auth_config c where c.key = 'mobile_email_domain';
  if dom is null or dom !~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$' then
    raise exception 'pft_auth_config.mobile_email_domain is missing or is not a valid domain name';
  end if;
  return p_digits || '@' || dom;
end $$;

-- 2) recovery tables: keep them closed to the API, but do not depend on BYPASSRLS of the function owner -------------------------------------------
alter table public.pft_recovery          no force row level security;
alter table public.pft_recovery_attempts no force row level security;
alter table public.pft_recovery          enable row level security;
alter table public.pft_recovery_attempts enable row level security;
revoke all on public.pft_recovery, public.pft_recovery_attempts from anon, authenticated;

-- 3) reset a forgotten password: mobile number + recovery code. Identical to 003 except that the account is found by its mobile e-mail identity.
--    Answers {ok:false,error:'invalid'} for an unknown number AND for a wrong code (same text, same cost); 5 wrong tries lock the number for 15 minutes.
create or replace function public.pft_reset_password(p_phone text, p_code text, p_password text) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions, auth, pg_temp as $$
declare
  ph text := public.pft_norm_mobile(p_phone);
  att public.pft_recovery_attempts%rowtype; uid uuid; h text; good boolean := false; newc text;
begin
  if ph !~ '^[1-9][0-9]{7,14}$' or length(coalesce(p_password, '')) < 8 or length(p_password) > 72 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtext('pft_reset:' || ph));        -- serialise tries for one number
  delete from public.pft_recovery_attempts where updated_at < now() - interval '1 day' and (locked_until is null or locked_until < now());
  select * into att from public.pft_recovery_attempts where phone = ph;
  if found and att.locked_until is not null and att.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'locked', 'retry_after', ceil(extract(epoch from att.locked_until - now())));
  end if;
  select u.id into uid from auth.users u where lower(u.email) = public.pft_mobile_email(ph) limit 1;   -- the account's mobile identity
  select r.code_hash into h from public.pft_recovery r where r.user_id = uid;
  if h is null then perform crypt('x', gen_salt('bf', 10)); else good := crypt(public.pft_code_norm(p_code), h) = h; end if;   -- one bcrypt either way
  if not good then
    insert into public.pft_recovery_attempts(phone, fails, updated_at) values (ph, 1, now())
    on conflict (phone) do update set fails = case when public.pft_recovery_attempts.fails + 1 >= 5 then 0 else public.pft_recovery_attempts.fails + 1 end,
      locked_until = case when public.pft_recovery_attempts.fails + 1 >= 5 then now() + interval '15 minutes' else null end, updated_at = now();
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  update auth.users set encrypted_password = crypt(p_password, gen_salt('bf', 10)), updated_at = now() where id = uid;   -- same bcrypt format GoTrue uses
  if to_regclass('auth.refresh_tokens') is not null then execute 'delete from auth.refresh_tokens where user_id = $1::text' using uid; end if;   -- sign out everywhere
  if to_regclass('auth.sessions') is not null then execute 'delete from auth.sessions where user_id = $1' using uid; end if;
  newc := public.pft_new_code();                                       -- the used code is dead; hand out a fresh one
  update public.pft_recovery set code_hash = crypt(public.pft_code_norm(newc), gen_salt('bf', 10)), created_at = now() where user_id = uid;
  delete from public.pft_recovery_attempts where phone = ph;
  return jsonb_build_object('ok', true, 'code', newc);
end $$;

-- 4) internal: give ONE existing auth user the mobile e-mail identity, in place (same id, same password hash, same data) ---------------------------
create or replace function public.pft_set_mobile_identity(p_uid uuid, p_email text) returns void
language plpgsql volatile security definer set search_path = public, auth, pg_temp as $$
declare old_email text;
begin
  select u.email into old_email from auth.users u where u.id = p_uid;
  update auth.users
     set email = p_email,
         email_confirmed_at = coalesce(email_confirmed_at, now()),
         raw_app_meta_data = case
           when old_email is not null and lower(old_email) <> p_email and (coalesce(raw_app_meta_data, '{}'::jsonb) ->> 'pft_original_email') is null
             then coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('pft_original_email', old_email)
           else raw_app_meta_data end,
         updated_at = now()
   where id = p_uid;
  -- GoTrue keeps a second copy of the address on the account's "email" identity row; keep both in step (the generated identities.email column follows identity_data)
  if to_regclass('auth.identities') is not null then
    if exists (select 1 from auth.identities i where i.user_id = p_uid and i.provider = 'email') then
      update auth.identities
         set identity_data = jsonb_set(coalesce(identity_data, '{}'::jsonb), '{email}', to_jsonb(p_email), true), updated_at = now()
       where user_id = p_uid and provider = 'email';
    else
      begin   -- an account created by the phone build has no e-mail identity yet: create it (column layout differs between GoTrue versions)
        if exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'identities' and column_name = 'provider_id') then
          insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
          values (p_uid::text, p_uid, jsonb_build_object('sub', p_uid::text, 'email', p_email, 'email_verified', true, 'phone_verified', false), 'email', now(), now(), now());
        else
          insert into auth.identities (id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
          values (p_uid::text, p_uid, jsonb_build_object('sub', p_uid::text, 'email', p_email, 'email_verified', true, 'phone_verified', false), 'email', now(), now(), now());
        end if;
      exception when others then
        raise warning 'pft: could not create the e-mail identity row for user %: %. The account itself was converted; check Authentication > Users.', p_uid, sqlerrm;
      end;
    end if;
  end if;
end $$;

-- 5) ONE-TIME helper for an EXISTING e-mail account. Run it yourself in the SQL editor (it is not callable through the API):
--        select public.pft_link_mobile('you@example.com', '9876543210');
--    The user id, the password and every financial record stay exactly as they were; only the sign-in name changes. Afterwards sign in with the mobile number + the OLD password.
create or replace function public.pft_link_mobile(p_email text, p_mobile text) returns text
language plpgsql volatile security definer set search_path = public, auth, pg_temp as $$
declare target text := public.pft_mobile_email(public.pft_norm_mobile(p_mobile)); uid uuid; cur text;
begin
  if target is null then raise exception 'not a valid mobile number: %', p_mobile; end if;
  select u.id, lower(u.email) into uid, cur from auth.users u where lower(u.email) = lower(trim(coalesce(p_email, ''))) limit 1;
  if uid is null then raise exception 'no account with that e-mail'; end if;
  if cur = target then return 'already linked: ' || target; end if;
  if exists (select 1 from auth.users u where lower(u.email) = target) then raise exception 'that mobile number already belongs to another account'; end if;
  perform public.pft_set_mobile_identity(uid, target);
  return 'linked ' || target || ' to user ' || uid::text;
end $$;

-- 6) ONE-TIME helper for accounts created by the earlier PHONE-identity build (003): their number is in auth.users.phone. Converts every such account in place.
--        select public.pft_adopt_phone_accounts();
create or replace function public.pft_adopt_phone_accounts() returns text
language plpgsql volatile security definer set search_path = public, auth, pg_temp as $$
declare r record; t text; n int := 0; s int := 0;
begin
  for r in select u.id, u.phone, u.email from auth.users u where u.phone ~ '^[1-9][0-9]{7,14}$' order by u.created_at loop
    t := public.pft_mobile_email(r.phone);
    if t is null or lower(coalesce(r.email, '')) = t then continue; end if;
    if exists (select 1 from auth.users x where lower(x.email) = t and x.id <> r.id) then s := s + 1; continue; end if;
    perform public.pft_set_mobile_identity(r.id, t);
    n := n + 1;
  end loop;
  return n::text || ' account(s) converted to the mobile e-mail identity, ' || s::text || ' skipped (that identity already belongs to another account)';
end $$;

-- 7) ROLLBACK helper: restore the original e-mail of an account that was converted from a real e-mail address.
--        select public.pft_unlink_mobile('9876543210');
create or replace function public.pft_unlink_mobile(p_mobile text) returns text
language plpgsql volatile security definer set search_path = public, auth, pg_temp as $$
declare target text := public.pft_mobile_email(public.pft_norm_mobile(p_mobile)); uid uuid; orig text;
begin
  if target is null then raise exception 'not a valid mobile number: %', p_mobile; end if;
  select u.id, u.raw_app_meta_data ->> 'pft_original_email' into uid, orig from auth.users u where lower(u.email) = target limit 1;
  if uid is null then raise exception 'no account with that mobile number'; end if;
  if orig is null then raise exception 'no original e-mail was saved for this account (it was created with a mobile number): nothing to restore'; end if;
  if exists (select 1 from auth.users x where lower(x.email) = lower(orig) and x.id <> uid) then raise exception 'the original e-mail now belongs to another account'; end if;
  perform public.pft_set_mobile_identity(uid, lower(orig));
  update auth.users set raw_app_meta_data = raw_app_meta_data - 'pft_original_email', updated_at = now() where id = uid;
  return 'restored ' || lower(orig) || ' for user ' || uid::text;
end $$;

-- 8) permissions: the helpers are for the SQL editor / other SECURITY DEFINER functions only. Only the reset function is reachable by the app.
revoke all on function public.pft_norm_mobile(text), public.pft_mobile_email(text), public.pft_set_mobile_identity(uuid, text),
  public.pft_link_mobile(text, text), public.pft_adopt_phone_accounts(), public.pft_unlink_mobile(text), public.pft_reset_password(text, text, text)
  from public, anon, authenticated;
grant execute on function public.pft_reset_password(text, text, text) to anon, authenticated;
