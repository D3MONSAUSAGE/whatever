-- Rollback of 0040: drops the About page rows and restores the original path list.
begin;
delete from public.traffic_daily where path in ('/about', '/es/about');
alter table public.traffic_daily drop constraint if exists traffic_daily_path_check;
alter table public.traffic_daily add constraint traffic_daily_path_check
  check (path ~ '^/(es(/(features|pricing|faq|support|contact))?|(features|pricing|faq|support|contact))?$');
commit;
