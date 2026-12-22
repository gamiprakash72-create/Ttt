-- Personal Finance Tracker mobile-login update (on top of 1.3.5) - Mobile number + password login (no SMS, no OTP). Safe to run more than once.
-- Run in the Supabase SQL editor AFTER schema.sql (new project) or after 002 (existing project). It NEVER deletes or rewrites financial data (public.pft_records is not touched except its policies).
--
-- What it does
--  1. Row Level Security becomes PER USER (user_id = auth.uid()) instead of "single owner only", so any registered user can use the cloud, and only their own rows.
--     public.pft_owner / pft_is_owner() are left in place (unused) so nothing is lost and the change can be reverted.
--  2. Adds the forgotten-password mechanism: a one-time RECOVERY CODE per user, stored only as a bcrypt hash in a table the API cannot read,
--     checked by SECURITY DEFINER functions with a per-number lockout (5 wrong tries => 15 minutes). No service_role key is used or needed anywhere in the app.
--  3. Removes the optional "block extra users" trigger (it would stop new registrations).
--  4. Adds pft_link_mobile(): ONE-TIME admin helper to give an EXISTING email account a mobile number, keeping its user id and therefore all its cloud data.
--
-- NOTE: the login identity is now an e-mail-based mobile identity: run 004_mobile_email_login.sql AFTER this file. 004 supersedes pft_reset_password and pft_link_mobile below,
--   and the Phone provider mentioned in older notes is NOT used any more. Dashboard settings: see SETUP-MOBILE-LOGIN.md.

create extension if not exists pgcrypto with schema extensions;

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

-- 2) recovery codes ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.pft_recovery (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  code_hash  text not null,                       -- bcrypt of the 20-character code; the code itself is never stored
  created_at timestamptz not null default now()
);
create table if not exists public.pft_recovery_attempts (
  phone        text primary key,                  -- keyed by the typed number, whether or not an account exists (no account enumeration)
  fails        int not null default 0,
  locked_until timestamptz,
  updated_at   timestamptz not null default now()
);
alter table public.pft_recovery enable row level security;          alter table public.pft_recovery force row level security;
alter table public.pft_recovery_attempts enable row level security; alter table public.pft_recovery_attempts force row level security;
revoke all on public.pft_recovery, public.pft_recovery_attempts from anon, authenticated;   -- no policies: not reachable through the API at all

create or replace function public.pft_code_norm(c text) returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(c, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

-- 20 characters from a 32-symbol alphabet (no I, O, 0, 1) = 100 bits. 256 is divisible by 32, so there is no modulo bias.
create or replace function public.pft_new_code() returns text
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  b bytea := gen_random_bytes(20); s text := ''; i int;
begin
  for i in 0..19 loop s := s || substr(alphabet, (get_byte(b, i) % 32) + 1, 1); end loop;
  return substr(s,1,4) || '-' || substr(s,5,4) || '-' || substr(s,9,4) || '-' || substr(s,13,4) || '-' || substr(s,17,4);
end $$;

-- signed-in user: (re)create MY recovery code. Returns it once; only its hash is stored.
create or replace function public.pft_issue_recovery_code() returns text
language plpgsql volatile security definer set search_path = public, extensions, pg_temp as $$
declare uid uuid := auth.uid(); c text;
begin
  if uid is null then raise exception 'not signed in' using errcode = '28000'; end if;
  c := public.pft_new_code();
  insert into public.pft_recovery(user_id, code_hash) values (uid, crypt(public.pft_code_norm(c), gen_salt('bf', 10)))
  on conflict (user_id) do update set code_hash = excluded.code_hash, created_at = now();
  return c;
end $$;

create or replace function public.pft_has_recovery() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.pft_recovery r where r.user_id = auth.uid())
$$;

-- anyone (not signed in): reset a forgotten password with mobile number + recovery code. Always answers {ok:false,...} for a wrong number OR a wrong code (same text).
create or replace function public.pft_reset_password(p_phone text, p_code text, p_password text) returns jsonb
language plpgsql volatile security definer set search_path = public, extensions, auth, pg_temp as $$
declare
  ph text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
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
  select u.id into uid from auth.users u where u.phone = ph limit 1;  -- GoTrue stores the number without "+"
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

revoke all on function public.pft_code_norm(text), public.pft_new_code(), public.pft_issue_recovery_code(), public.pft_has_recovery(), public.pft_reset_password(text, text, text) from public, anon, authenticated;
grant execute on function public.pft_issue_recovery_code(), public.pft_has_recovery() to authenticated;
grant execute on function public.pft_reset_password(text, text, text) to anon, authenticated;

-- 3) remove the single-user sign-up block if it was installed (optional-block-signups.sql) ----------------------------------------------
do $$ begin
  drop trigger if exists pft_block_extra_users on auth.users;
exception when others then
  raise notice 'Could not drop trigger pft_block_extra_users (%). Drop it by hand if registration says sign-ups are closed.', sqlerrm;
end $$;

-- 4) ONE-TIME helper for an EXISTING email account (the old owner): give it a mobile number so it can sign in with mobile + its current password.
--    Run it yourself in the SQL editor (it is not callable through the API):
--        select public.pft_link_mobile('you@example.com', '9876543210');
--    The user id stays the same, so every cloud record stays visible to that account. The email and password are unchanged.
create or replace function public.pft_link_mobile(p_email text, p_mobile text) returns text
language plpgsql volatile security definer set search_path = public, auth, pg_temp as $$
declare d text := regexp_replace(coalesce(p_mobile, ''), '[^0-9]', '', 'g'); uid uuid;
begin
  if d ~ '^[6-9][0-9]{9}$' then d := '91' || d; end if;                -- bare Indian number
  if d !~ '^[1-9][0-9]{7,14}$' then raise exception 'not a valid mobile number: %', p_mobile; end if;
  if exists (select 1 from auth.users where phone = d) then raise exception 'that mobile number already belongs to an account'; end if;
  select id into uid from auth.users where lower(email) = lower(p_email);
  if uid is null then raise exception 'no account with that email'; end if;
  update auth.users set phone = d, phone_confirmed_at = coalesce(phone_confirmed_at, now()), updated_at = now() where id = uid;
  return 'linked +' || d || ' to ' || uid::text;
end $$;
revoke all on function public.pft_link_mobile(text, text) from public, anon, authenticated;
