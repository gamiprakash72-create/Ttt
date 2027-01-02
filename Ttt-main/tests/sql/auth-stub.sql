-- Minimal stand-in for Supabase's auth schema so supabase/schema.sql can run on plain PostgreSQL. NOT Supabase.
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text unique, phone text unique, encrypted_password text, phone_confirmed_at timestamptz, email_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, updated_at timestamptz, created_at timestamptz not null default now());
-- GoTrue (newer layout) keeps one identity row per login method; identities.email is generated from identity_data
create table if not exists auth.identities (id uuid primary key default gen_random_uuid(), provider_id text not null, user_id uuid not null references auth.users(id) on delete cascade, identity_data jsonb not null, provider text not null, last_sign_in_at timestamptz, created_at timestamptz default now(), updated_at timestamptz default now(), email text generated always as (lower(identity_data->>'email')) stored);
create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade);
create table if not exists auth.refresh_tokens (id bigserial primary key, user_id varchar, session_id uuid references auth.sessions(id) on delete cascade);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
end $$;
grant usage on schema auth to authenticated, anon; grant usage on schema public to authenticated, anon;
create schema if not exists extensions; create extension if not exists pgcrypto with schema extensions;
grant usage on schema extensions to authenticated, anon;
