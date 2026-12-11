-- Minimal stand-in for the Supabase pieces the migrations rely on (roles, auth schema, auth.uid()).
create role anon nologin; create role authenticated nologin; create role service_role nologin;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb not null default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
create publication supabase_realtime;
create schema realtime;
create table realtime.messages (id bigserial primary key, topic text);
create function realtime.topic() returns text language sql stable as $$ select current_setting('app.topic', true) $$;
alter table realtime.messages enable row level security;
grant usage on schema realtime to authenticated; grant select, insert on realtime.messages to authenticated; grant usage on all sequences in schema realtime to authenticated;
create schema t;
grant usage on schema t to public;
create function t.assert(c boolean, msg text) returns void language plpgsql as $$
begin if c is not true then raise exception 'ASSERT FAILED: %', msg; end if; raise notice 'ok - %', msg; end $$;
create function t.as_user(u uuid) returns void language sql as $$ select set_config('app.uid', u::text, false) $$;
create function t.fails(q text, pat text) returns void language plpgsql as $$
declare failed boolean := false;
begin
  begin execute q;
  exception when others then
    failed := true;
    if sqlerrm not ilike '%' || pat || '%' then raise exception 'ASSERT FAILED: wrong error for [%]: %', q, sqlerrm; end if;
  end;
  if not failed then raise exception 'ASSERT FAILED: expected error "%" but succeeded: %', pat, q; end if;
  raise notice 'ok - rejected: %', pat;
end $$;
create function t.befriend(a uuid, b uuid) returns void language plpgsql as $$ begin insert into public.friendships(user_a, user_b) values (least(a, b), greatest(a, b)) on conflict do nothing; end $$;
create function t.ist(d date, hrs numeric) returns timestamptz language sql immutable as $$ select (d::timestamp + (hrs * interval '1 hour')) at time zone 'Asia/Kolkata' $$;
