-- 0043 (PAN-38): scrolling ticker saved with a menu board. Additive and re-runnable.
--   * menus.ticker: jsonb, nullable. The board's PUBLISHED ticker, the only copy TVs read. null (every existing
--     board, and every board that never published one) means the board adds no ticker. Same shape as
--     displays.ticker (0042, lib/ticker.ts): { enabled, message <= 200 code points, speed, textColor, backgroundColor, updatedAt }.
--     Written on Publish (POST /api/layout-studio mode publish, POST/PATCH /api/menus). A draft keeps its working copy
--     inside menus.content and never changes this column.
--   * Not part of the board image or content_version: changing it never re-renders the board or restarts playback.
--     On a TV the screen's own ticker (displays.ticker) wins when it is on.
-- No existing column, row, function or policy is altered or removed.
-- Rollback: supabase/rollback/0043_menu_ticker.sql.

begin;

alter table public.menus add column if not exists ticker jsonb;
do $$ begin
  alter table public.menus add constraint menus_ticker_check
    check (ticker is null or (jsonb_typeof(ticker) = 'object' and octet_length(ticker::text) <= 4096));
exception when duplicate_object then null;
end $$;

commit;
