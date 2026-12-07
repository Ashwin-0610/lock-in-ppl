-- Lock down privileges: clients may only SELECT (through RLS) and call public RPC functions.
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;

-- app_private is not exposed through the API. Only the RLS helper functions need to be callable by policies.
revoke all on all functions in schema app_private from public, anon, authenticated;
revoke all on all tables in schema app_private from public, anon, authenticated;
grant usage on schema app_private to authenticated;
grant execute on function app_private.is_group_member(uuid), app_private.is_room_member(uuid), app_private.shares_circle(uuid) to authenticated;
