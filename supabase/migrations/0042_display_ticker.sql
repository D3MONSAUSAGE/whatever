-- 0042 (PAN-37): scrolling ticker per screen. Additive and re-runnable.
--   * displays.ticker: jsonb, nullable. null (every existing screen, and every new screen: claim_pairing does not
--     write it) means the ticker is off. Shape (lib/ticker.ts, docs in API_CONTRACT):
--       { enabled: boolean, message: text <= 200, speed: 'slow'|'normal'|'fast', textColor: '#rrggbb',
--         backgroundColor: '#rrggbb', updatedAt: iso }
--     Written only by PATCH /api/displays/:id { ticker } and POST /api/screen-groups/:id/settings { ticker }.
--     The TV reads it on its normal poll; it is not part of content_version, so a change never restarts playback.
-- No existing column, row, function or policy is altered or removed.
-- Rollback: supabase/rollback/0042_display_ticker.sql.

begin;

alter table public.displays add column if not exists ticker jsonb;
do $$ begin
  alter table public.displays add constraint displays_ticker_check
    check (ticker is null or (jsonb_typeof(ticker) = 'object' and octet_length(ticker::text) <= 4096));
exception when duplicate_object then null;
end $$;

commit;
