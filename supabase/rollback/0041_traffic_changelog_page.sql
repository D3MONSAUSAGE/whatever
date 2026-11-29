-- Rollback of 0041: drops the Changelog page rows and restores the 0040 path list (About still allowed).
begin;
delete from public.traffic_daily where path in ('/changelog', '/es/changelog');
alter table public.traffic_daily drop constraint if exists traffic_daily_path_check;
alter table public.traffic_daily add constraint traffic_daily_path_check
  check (path ~ '^/(es(/(features|pricing|faq|support|contact|about))?|(features|pricing|faq|support|contact|about))?$');
commit;
