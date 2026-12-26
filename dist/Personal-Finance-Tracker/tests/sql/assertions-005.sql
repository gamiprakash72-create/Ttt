-- Assertions for migration 005 (Email + Password only). Run on REAL PostgreSQL with an auth stub (NOT Supabase) AFTER the legacy objects + 005.
\set ON_ERROR_STOP on
select id as ua from auth.users where email='owner@test' \gset
select id as ub from auth.users where email='intruder@test' \gset
create or replace function pg_temp.expect(label text, ok boolean) returns void language plpgsql as $$ begin
  if not ok then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

-- A) policies are per user, no owner gate, and both users can use the app
select pg_temp.expect('policies use user_id = auth.uid() only (no pft_is_owner)', (select count(*) from pg_policies where tablename='pft_records' and coalesce(qual,with_check) like '%auth.uid()%' and coalesce(qual,with_check) not like '%pft_is_owner%')=4);
set role authenticated; select set_config('request.jwt.claim.sub', :'ua', false);
insert into public.pft_records(kind,rec_id,payload,client_mod) values ('note','n_a','cipherA',1);
reset role; set role authenticated; select set_config('request.jwt.claim.sub', :'ub', false);
select pg_temp.expect('a second registered user can write (no single-owner lock)', (select count(*) from public.pft_records)=0);
insert into public.pft_records(kind,rec_id,payload,client_mod) values ('note','n_b','cipherB',1);
select pg_temp.expect('user B sees only B rows', (select count(*) from public.pft_records)=1 and (select payload from public.pft_records)='cipherB');
update public.pft_records set payload='hacked' where rec_id='n_a';
delete from public.pft_records where rec_id='n_a';
do $$ begin begin insert into public.pft_records(user_id,kind,rec_id,payload) values (gen_random_uuid(),'note','n_spoof','x');
  perform pg_temp.expect('user_id is forced to the caller (spoofed user_id ignored)', (select count(*) from public.pft_records where rec_id='n_spoof' and user_id=auth.uid())=1);
  exception when others then perform pg_temp.expect('spoofed user_id rejected', true); end; end $$;
reset role;
select pg_temp.expect('user A row untouched by user B update/delete', (select payload from public.pft_records where rec_id='n_a')='cipherA');
set role anon; do $$ begin begin perform count(*) from public.pft_records; perform pg_temp.expect('anon cannot read', false);
  exception when insufficient_privilege then perform pg_temp.expect('anon cannot read', true); end; end $$; reset role;

-- B) every mobile-login object is gone
select pg_temp.expect('no mobile/recovery functions remain', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('pft_reset_password','pft_issue_recovery_code','pft_has_recovery','pft_new_code','pft_code_norm','pft_link_mobile','pft_adopt_phone_accounts','pft_unlink_mobile','pft_set_mobile_identity','pft_mobile_email','pft_norm_mobile','pft_block_extra_users'))=0);
select pg_temp.expect('no mobile/recovery tables remain', (select count(*) from pg_tables where schemaname='public' and tablename in ('pft_recovery','pft_recovery_attempts','pft_auth_config'))=0);
select pg_temp.expect('sign-up block trigger removed', (select count(*) from pg_trigger where tgname='pft_block_extra_users')=0);

-- C) financial data untouched
select pg_temp.expect('financial rows still present after migration', (select count(*) from public.pft_records where rec_id in ('n_a','n_b'))=2);

-- D) in-place conversion of an existing account to a real e-mail
insert into auth.users(email, encrypted_password, raw_app_meta_data) values ('919876543210@old-domain.example','HASH-KEPT','{}'::jsonb);
insert into auth.identities(provider_id,user_id,identity_data,provider) select id::text,id,jsonb_build_object('sub',id::text,'email',email),'email' from auth.users where email='919876543210@old-domain.example';
select id as um from auth.users where email='919876543210@old-domain.example' \gset
select set_config('request.jwt.claim.sub', :'um', false);   -- the pft_touch trigger stamps auth.uid() on every row
insert into public.pft_records(user_id,kind,rec_id,payload) values (:'um','note','n_m','cipherM');
select public.pft_change_login_email('919876543210@OLD-domain.example', 'Real.User@Example.com');
select pg_temp.expect('account now signs in with the real e-mail (lower-cased)', (select email from auth.users where id=:'um')='real.user@example.com');
select pg_temp.expect('same user id, same password hash', (select encrypted_password from auth.users where id=:'um')='HASH-KEPT');
select pg_temp.expect('identity row follows', (select email from auth.identities where user_id=:'um')='real.user@example.com');
select pg_temp.expect('financial rows follow the same user id', (select count(*) from public.pft_records where user_id=:'um')=1);
select pg_temp.expect('previous sign-in name kept in app metadata', (select raw_app_meta_data->>'pft_previous_email' from auth.users where id=:'um')='919876543210@old-domain.example');
do $$ begin begin perform public.pft_change_login_email('real.user@example.com','owner@test'); perform pg_temp.expect('cannot take another account''s e-mail', false);
  exception when others then perform pg_temp.expect('cannot take another account''s e-mail', true); end; end $$;
do $$ begin begin perform public.pft_change_login_email('real.user@example.com','not-an-email'); perform pg_temp.expect('invalid e-mail refused', false);
  exception when others then perform pg_temp.expect('invalid e-mail refused', true); end; end $$;
set role authenticated; do $$ begin begin perform public.pft_change_login_email('owner@test','x@y.com'); perform pg_temp.expect('helper not callable by signed-in users', false);
  exception when insufficient_privilege then perform pg_temp.expect('helper not callable by signed-in users', true); end; end $$; reset role;
set role anon; do $$ begin begin perform public.pft_change_login_email('owner@test','x@y.com'); perform pg_temp.expect('helper not callable by anon', false);
  exception when insufficient_privilege then perform pg_temp.expect('helper not callable by anon', true); end; end $$; reset role;
\echo ALL 005 ASSERTIONS PASSED
