-- Rollback for 0042_display_ticker.sql. Removes only what 0042 added. The app keeps working without the column:
-- every screen reports ticker null (off), ticker writes return 503 "not available yet", and TVs show no ticker.
begin;
alter table public.displays drop constraint if exists displays_ticker_check;
alter table public.displays drop column if exists ticker;
commit;
