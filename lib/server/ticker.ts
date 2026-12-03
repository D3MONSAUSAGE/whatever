import { db } from "@/lib/server/supabase";
import { isMissingSchema } from "@/lib/server/schema";
import { BOARD_TICKERS_MAX, parseTickerInput, playerTicker, readTicker, TICKER_ERROR_CODES, TICKER_MESSAGE_MAX, type PlayerBoardTickers, type TickerInputError, type TickerSettings } from "@/lib/ticker";

export const TICKER_NOT_READY = "The ticker isn't available yet. Try again after the next update.";

const INPUT_MESSAGES: Record<TickerInputError, string> = {
  shape: "Send the ticker settings.",
  message: `Enter a ticker message of up to ${TICKER_MESSAGE_MAX} characters.`,
  speed: "Choose slow, normal or fast.",
  color: "Choose colors as #rrggbb.",
  contrast: "The text and background colors are too close to read. Pick colors with more contrast.",
};

export function tickerInputMessage(error: TickerInputError) {
  return INPUT_MESSAGES[error];
}

export function tickerInputCode(error: TickerInputError) {
  return TICKER_ERROR_CODES[error];
}

/**
 * A request's `ticker` value. `null` resets the screen (stored value becomes SQL null: message and colors are
 * forgotten, GET returns `ticker: null`). An object is validated and stored as sent (omitted fields take defaults).
 */
export function parseTickerBody(raw: unknown): { ticker: TickerSettings | null } | { message: string; code: string } {
  if (raw === null) return { ticker: null };
  const parsed = parseTickerInput(raw);
  if (!parsed.ok) return { message: tickerInputMessage(parsed.error), code: tickerInputCode(parsed.error) };
  return { ticker: parsed.ticker };
}

/**
 * Writes the same ticker onto exactly these active screens of the account (and no others). It touches only
 * displays.ticker: content_version, assignments and playback are left alone, so TVs pick it up on their next
 * poll without reloading what they play.
 */
export async function writeTicker(accountId: string, displayIds: string[], ticker: TickerSettings | null) {
  if (!displayIds.length) return { ok: true as const, ids: [] as string[], ticker: null as TickerSettings | null };
  const stored: TickerSettings | null = ticker ? { ...ticker, updatedAt: new Date().toISOString() } : null;
  const written = await db()
    .from("displays")
    .update({ ticker: stored })
    .eq("account_id", accountId)
    .eq("status", "active")
    .in("id", displayIds)
    .select("id");
  if (written.error) return { ok: false as const, notReady: isMissingSchema(written.error) };
  return { ok: true as const, ids: (written.data ?? []).map((row) => String(row.id)), ticker: stored };
}

/* ---------------------------------------------- PAN-38 board ticker (menus.ticker, 0043) ---------------------------------------------- */

/**
 * Writes a board's PUBLISHED ticker (menus.ticker). Only that column changes: the board image, its playlist and every
 * screen's content version are left alone, so TVs pick it up on their next poll without reloading what they play.
 * `null` (or a ticker that is off with no message) stores SQL null. A missing column (0043 not applied) is reported
 * as notReady and changes nothing.
 */
export async function writeMenuTicker(accountId: string, menuId: string, ticker: TickerSettings | null) {
  const keep = ticker && (ticker.enabled || ticker.message) ? { ...ticker, updatedAt: new Date().toISOString() } : null;
  const written = await db().from("menus").update({ ticker: keep }).eq("id", menuId).eq("account_id", accountId).select("id");
  if (written.error) return { ok: false as const, notReady: isMissingSchema(written.error) };
  return { ok: true as const, found: (written.data ?? []).length > 0, ticker: keep };
}

/** Published tickers of these boards (id → settings or null). Empty when 0043 is missing; never throws. */
export async function readMenuTickers(accountId: string, menuIds: string[]): Promise<Map<string, TickerSettings | null>> {
  const out = new Map<string, TickerSettings | null>();
  if (!menuIds.length) return out;
  try {
    const rows = await db().from("menus").select("id, ticker").eq("account_id", accountId).in("id", menuIds);
    if (rows.error) return out;
    for (const row of rows.data ?? []) out.set(String(row.id), readTicker(row.ticker));
  } catch { /* column missing or storage hiccup: boards show no ticker */ }
  return out;
}

type BoardRow = { id: unknown; media_id: unknown; playlist_id: unknown; ticker: unknown };

/**
 * For the TV poll: every board in the account whose published ticker is on, keyed by the media id of the board image
 * a screen can be showing (the board's own image on its playlist, and its stored media id). Null when there are none,
 * so the poll answer stays byte-identical for accounts that never use a board ticker. Never throws.
 */
export async function boardTickersFor(accountId: string): Promise<PlayerBoardTickers | null> {
  if (!accountId) return null;
  try {
    const rows = await db().from("menus").select("id, media_id, playlist_id, ticker").eq("account_id", accountId).not("ticker", "is", null).limit(BOARD_TICKERS_MAX);
    if (rows.error) return null;
    const on = ((rows.data ?? []) as BoardRow[]).map((row) => ({ row, ticker: playerTicker(row.ticker) })).filter((x) => x.ticker);
    if (!on.length) return null;
    const playlistIds = [...new Set(on.map((x) => String(x.row.playlist_id ?? "")).filter(Boolean))];
    const [items, promos] = playlistIds.length
      ? await Promise.all([
        db().from("playlist_items").select("id, playlist_id, media_id, position").eq("account_id", accountId).eq("kind", "published").in("playlist_id", playlistIds),
        db().from("promos").select("media_id").eq("account_id", accountId),
      ])
      : [{ data: [], error: null }, { data: [], error: null }];
    const promoMedia = new Set(promos.error ? [] : ((promos.data ?? []) as { media_id: unknown }[]).map((row) => String(row.media_id ?? "")).filter(Boolean));
    const byPlaylist = new Map<string, { id: string; mediaId: string; position: number }[]>();
    for (const item of (items.error ? [] : (items.data ?? [])) as { id: unknown; playlist_id: unknown; media_id: unknown; position: unknown }[]) {
      const mediaId = String(item.media_id ?? "");
      if (!mediaId || promoMedia.has(mediaId)) continue;
      const list = byPlaylist.get(String(item.playlist_id)) ?? [];
      list.push({ id: String(item.id), mediaId, position: Number(item.position ?? 0) });
      byPlaylist.set(String(item.playlist_id), list);
    }
    const out: PlayerBoardTickers = {};
    for (const { row, ticker } of on) {
      const stored = row.media_id ? String(row.media_id) : "";
      const list = (byPlaylist.get(String(row.playlist_id ?? "")) ?? []).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
      // Same rule as boardItemMedia (lib/server/layout-boards.ts): the stored id when it is on the playlist, else the
      // first non-promotion row. A draft's preview still (not on any playlist) is harmless to include.
      const onPlaylist = list.some((x) => x.mediaId === stored) ? stored : list[0]?.mediaId ?? "";
      for (const id of [stored, onPlaylist]) if (id && !out[id]) out[id] = ticker!;
    }
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}
