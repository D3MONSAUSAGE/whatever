-- Rollback of 0045. Removes the /create and /giveaway counter rows, restores the path list as it was in
-- production before 0045 (0031 list: 0040/0041 were not applied there), drops the 0045 functions and table,
-- and restores dev_traffic_snapshot exactly as 0031 defined it.
begin;
delete from public.traffic_daily where path in ('/create', '/es/create', '/giveaway', '/es/giveaway', '/about', '/es/about', '/changelog', '/es/changelog');
alter table public.traffic_daily drop constraint if exists traffic_daily_path_check;
alter table public.traffic_daily add constraint traffic_daily_path_check
  check (path ~ '^/(es(/(features|pricing|faq|support|contact))?|(features|pricing|faq|support|contact))?$');
drop function if exists public.traffic_record_app(date, text, boolean, text, text, text);
drop function if exists public.funnel_record_source(date, text, text, text, text, text);
drop function if exists public.dev_funnel_source_snapshot(uuid, date, date);
drop table if exists public.funnel_source_daily;


-- Restore dev_traffic_snapshot as 0031 defined it.
create or replace function public.dev_traffic_snapshot(p_actor uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_to date := coalesce(p_to, current_date);
  v_from date := greatest(coalesce(p_from, v_to - 30), v_to - 400);
begin
  if not public.traffic_caller_is_service() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if not public.is_developer(p_actor) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'generated_at', now(),
    'from', v_from,
    'to', v_to,
    'first_day', (select min(day) from public.traffic_daily),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'visitors', d.visitors, 'page_views', d.page_views, 'landings', d.landings) order by d.day)
      from (
        select g.day,
               coalesce((select u.visitors from public.traffic_unique_daily u where u.day = g.day), 0)
                 + (select count(*)::int from public.traffic_visitors v where v.day = g.day) as visitors,
               coalesce((select sum(t.page_views)::int from public.traffic_daily t where t.day = g.day), 0) as page_views,
               coalesce((select sum(t.landings)::int from public.traffic_daily t where t.day = g.day), 0) as landings
        from (select gs::date as day from generate_series(v_from::timestamp, v_to::timestamp, interval '1 day') as gs) g
      ) d
    ), '[]'::jsonb),
    'pages', coalesce((
      select jsonb_agg(jsonb_build_object('path', path, 'page_views', page_views, 'landings', landings) order by landings desc, page_views desc, path)
      from (
        select path, sum(page_views)::int as page_views, sum(landings)::int as landings
        from public.traffic_daily where day between v_from and v_to group by path
      ) p
    ), '[]'::jsonb),
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object('channel', channel, 'referrer_host', referrer_host, 'utm_source', utm_source, 'landings', landings) order by landings desc)
      from (
        select channel, referrer_host, utm_source, sum(landings)::int as landings
        from public.traffic_daily where day between v_from and v_to and channel <> '' group by channel, referrer_host, utm_source
      ) s
    ), '[]'::jsonb)
  );
end $$;
revoke execute on function public.dev_traffic_snapshot(uuid, date, date) from public, anon, authenticated;
grant execute on function public.dev_traffic_snapshot(uuid, date, date) to service_role;
commit;
