-- Rollback of 0046: restores the 0045 path list. Guide rows are NOT deleted (no data is dropped); if any
-- guide rows exist, decide deliberately what to do with them before restoring the stricter check, otherwise
-- re-adding the 0045 constraint fails and nothing changes.
begin;
alter table public.traffic_daily drop constraint if exists traffic_daily_path_check;
alter table public.traffic_daily add constraint traffic_daily_path_check
  check (path ~ '^/(es(/(features|pricing|faq|support|contact|about|changelog|create|giveaway))?|(features|pricing|faq|support|contact|about|changelog|create|giveaway))?$');
commit;
