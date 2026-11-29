-- 0041 Count page views of the new Changelog page (/changelog, /es/changelog) in the cookieless traffic counter (0031).
-- Additive: widens the allowed path list of public.traffic_daily. No new data, no other change. Safe to re-run.
-- Until this is applied, /changelog views are simply not counted (the collector ignores the rejected insert).
-- Rollback: supabase/rollback/0041_traffic_changelog_page.sql

begin;

alter table public.traffic_daily drop constraint if exists traffic_daily_path_check;
alter table public.traffic_daily add constraint traffic_daily_path_check
  check (path ~ '^/(es(/(features|pricing|faq|support|contact|about|changelog))?|(features|pricing|faq|support|contact|about|changelog))?$');

commit;
