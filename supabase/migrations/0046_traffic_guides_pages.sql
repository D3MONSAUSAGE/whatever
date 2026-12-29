-- 0046 Count page views of the public setup guides (/guides/<slug>, /es/guides/<slug>) in the cookieless
-- traffic counter (0031). Additive: widens the allowed path list of public.traffic_daily. No new data, no
-- other change. Safe to re-run. Builds on the 0045 list, which is what production has.
-- Guide paths are matched by pattern (/guides/<slug> and /es/guides/<slug>, lowercase letters, digits and
-- single hyphens) so future guides are counted too. Every other path stays exactly as strict as in 0045.
-- Until this is applied, guide views are simply not counted (the collector ignores the rejected insert).
-- Rollback: supabase/rollback/0046_traffic_guides_pages.sql

begin;

alter table public.traffic_daily drop constraint if exists traffic_daily_path_check;
alter table public.traffic_daily add constraint traffic_daily_path_check
  check (path ~ '^/(es(/(features|pricing|faq|support|contact|about|changelog|create|giveaway)|/guides/[a-z0-9]+(-[a-z0-9]+)*)?|guides/[a-z0-9]+(-[a-z0-9]+)*|(features|pricing|faq|support|contact|about|changelog|create|giveaway))?$');

commit;
