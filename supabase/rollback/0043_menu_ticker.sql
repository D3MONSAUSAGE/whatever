-- Rollback for 0043_menu_ticker.sql. Removes only what 0043 added. The app keeps working without the column:
-- boards report ticker null (off), board ticker publishes are skipped, and TVs show only the screen's own ticker.
begin;
alter table public.menus drop constraint if exists menus_ticker_check;
alter table public.menus drop column if exists ticker;
commit;
