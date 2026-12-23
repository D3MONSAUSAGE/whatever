-- 0045 /create (and /giveaway) landing tracking + funnel events by traffic source. Additive; safe to re-run.
-- Requires 0031 (traffic_daily, traffic_caller_is_service) and 0032/0038 (funnel events).
--
-- 1. traffic_daily: widens the allowed path list so /create, /es/create, /giveaway, /es/giveaway, /about,
--    /es/about, /changelog and /es/changelog can be counted. Existing rows stay valid. (Also covers 0040 and
--    0041, which were never applied in production.)
-- 2. traffic_record_app: records one /create page view WITHOUT touching the daily visitor hashes, so the
--    headline visitor counts of the Website traffic tab stay marketing-only.
-- 3. dev_traffic_snapshot: replaced with the same output plus marketing-only daily/sources and an additive
--    "create" block. Visitors are unchanged (see 2). Existing keys keep their meaning for marketing pages.
-- 4. funnel_source_daily + funnel_record_source + dev_funnel_source_snapshot: the same cookieless funnel
--    counters as funnel_daily, split by channel, utm_source and utm_campaign. funnel_daily and funnel_record
--    are NOT changed.
-- Privacy: aggregate daily counters only; no IP, user agent, cookie, account or visitor id is stored.
-- Rollback: supabase/rollback/0045_create_tracking_funnel_source.sql

begin;

-- ---------------------------------------------------------------- 1. paths
alter table public.traffic_daily drop constraint if exists traffic_daily_path_check;
alter table public.traffic_daily add constraint traffic_daily_path_check
  check (path ~ '^/(es(/(features|pricing|faq|support|contact|about|changelog|create|giveaway))?|(features|pricing|faq|support|contact|about|changelog|create|giveaway))?$');

-- ---------------------------------------------------------------- 2. /create page views (no visitor hash)
create or replace function public.traffic_record_app(
  p_day date, p_path text, p_landing boolean,
  p_channel text, p_referrer_host text, p_utm_source text
)
returns void
language plpgsql volatile security definer
set search_path = ''
as $$
begin
  if not public.traffic_caller_is_service() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_path is null or p_path not in ('/create', '/es/create') then
    raise exception 'unsupported_path' using errcode = '22023';
  end if;

  insert into public.traffic_daily (day, path, channel, referrer_host, utm_source, page_views, landings)
  values (
    p_day, p_path,
    case when p_landing then coalesce(p_channel, 'direct') else '' end,
    case when p_landing then coalesce(p_referrer_host, '') else '' end,
    case when p_landing then coalesce(p_utm_source, '') else '' end,
    1, case when p_landing then 1 else 0 end
  )
  on conflict (day, path, channel, referrer_host, utm_source)
  do update set page_views = public.traffic_daily.page_views + 1,
                landings = public.traffic_daily.landings + excluded.landings;

  delete from public.traffic_daily where day < p_day - 400;
end $$;

-- ---------------------------------------------------------------- 3. snapshot with marketing-only totals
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
    'first_day', (select min(day) from public.traffic_daily where path not in ('/create', '/es/create', '/giveaway', '/es/giveaway')),
    -- Marketing pages only: /create and /giveaway rows are left out of the daily totals.
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'visitors', d.visitors, 'page_views', d.page_views, 'landings', d.landings) order by d.day)
      from (
        select g.day,
               coalesce((select u.visitors from public.traffic_unique_daily u where u.day = g.day), 0)
                 + (select count(*)::int from public.traffic_visitors v where v.day = g.day) as visitors,
               coalesce((select sum(t.page_views)::int from public.traffic_daily t where t.day = g.day and t.path not in ('/create', '/es/create', '/giveaway', '/es/giveaway')), 0) as page_views,
               coalesce((select sum(t.landings)::int from public.traffic_daily t where t.day = g.day and t.path not in ('/create', '/es/create', '/giveaway', '/es/giveaway')), 0) as landings
        from (select gs::date as day from generate_series(v_from::timestamp, v_to::timestamp, interval '1 day') as gs) g
      ) d
    ), '[]'::jsonb),
    -- Every counted path, /create included (shown as its own row).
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
        from public.traffic_daily where day between v_from and v_to and channel <> '' and path not in ('/create', '/es/create', '/giveaway', '/es/giveaway')
        group by channel, referrer_host, utm_source
      ) s
    ), '[]'::jsonb),
    -- Additive (0045): /create only.
    'create', jsonb_build_object(
      'first_day', (select min(day) from public.traffic_daily where path in ('/create', '/es/create')),
      'page_views', coalesce((select sum(page_views)::int from public.traffic_daily where day between v_from and v_to and path in ('/create', '/es/create')), 0),
      'landings', coalesce((select sum(landings)::int from public.traffic_daily where day between v_from and v_to and path in ('/create', '/es/create')), 0),
      'daily', coalesce((
        select jsonb_agg(jsonb_build_object('day', day, 'page_views', pv, 'landings', l) order by day)
        from (
          select day, sum(page_views)::int as pv, sum(landings)::int as l
          from public.traffic_daily where day between v_from and v_to and path in ('/create', '/es/create') group by day
        ) c
      ), '[]'::jsonb),
      'sources', coalesce((
        select jsonb_agg(jsonb_build_object('channel', channel, 'referrer_host', referrer_host, 'utm_source', utm_source, 'landings', landings) order by landings desc)
        from (
          select channel, referrer_host, utm_source, sum(landings)::int as landings
          from public.traffic_daily where day between v_from and v_to and channel <> '' and path in ('/create', '/es/create')
          group by channel, referrer_host, utm_source
        ) s
      ), '[]'::jsonb)
    )
  );
end $$;

-- ---------------------------------------------------------------- 4. funnel events by source
create table if not exists public.funnel_source_daily (
  day date not null,
  event text not null check (event in (
    'cta_click', 'signup_view', 'signup_submit', 'signup_error', 'template_try',
    'guest_open', 'guest_edit', 'guest_preview', 'guest_action', 'signup_prompt'
  )),
  detail text not null default '' check (detail ~ '^[a-z_]{0,30}$'),
  channel text not null default 'direct' check (channel in ('meta', 'google_ads', 'google_organic', 'referral', 'campaign_other', 'direct')),
  utm_source text not null default '' check (utm_source ~ '^[a-z0-9._-]{0,60}$'),
  utm_campaign text not null default '' check (utm_campaign ~ '^[a-z0-9._-]{0,100}$'),
  count integer not null default 0 check (count >= 0),
  primary key (day, event, detail, channel, utm_source, utm_campaign)
);

alter table public.funnel_source_daily enable row level security;
revoke all on public.funnel_source_daily from public, anon, authenticated;

create or replace function public.funnel_record_source(
  p_day date, p_event text, p_detail text, p_channel text, p_utm_source text, p_utm_campaign text
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.traffic_caller_is_service() then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  insert into public.funnel_source_daily (day, event, detail, channel, utm_source, utm_campaign, count)
  values (
    p_day, p_event, coalesce(p_detail, ''),
    case when p_channel in ('meta', 'google_ads', 'google_organic', 'referral', 'campaign_other', 'direct') then p_channel else 'direct' end,
    coalesce(p_utm_source, ''), coalesce(p_utm_campaign, ''), 1
  )
  on conflict (day, event, detail, channel, utm_source, utm_campaign) do update set count = public.funnel_source_daily.count + 1;
  delete from public.funnel_source_daily where day < p_day - 400;
end $$;

create or replace function public.dev_funnel_source_snapshot(p_actor uuid, p_from date, p_to date)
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
    'first_day', (select min(day) from public.funnel_source_daily),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('event', event, 'detail', detail, 'channel', channel, 'utm_source', utm_source, 'utm_campaign', utm_campaign, 'count', n)
                       order by event, detail, channel, utm_source, utm_campaign)
      from (
        select event, detail, channel, utm_source, utm_campaign, sum(count)::int as n
        from public.funnel_source_daily where day between v_from and v_to
        group by event, detail, channel, utm_source, utm_campaign
      ) r
    ), '[]'::jsonb)
  );
end $$;

revoke execute on function public.traffic_record_app(date, text, boolean, text, text, text) from public, anon, authenticated;
revoke execute on function public.funnel_record_source(date, text, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.dev_funnel_source_snapshot(uuid, date, date) from public, anon, authenticated;
revoke execute on function public.dev_traffic_snapshot(uuid, date, date) from public, anon, authenticated;
grant execute on function public.traffic_record_app(date, text, boolean, text, text, text) to service_role;
grant execute on function public.funnel_record_source(date, text, text, text, text, text) to service_role;
grant execute on function public.dev_funnel_source_snapshot(uuid, date, date) to service_role;
grant execute on function public.dev_traffic_snapshot(uuid, date, date) to service_role;

commit;
