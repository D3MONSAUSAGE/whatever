import { db } from "@/lib/server/supabase";
import { isMissingSchema } from "@/lib/server/schema";
import { parseTickerInput, TICKER_ERROR_CODES, TICKER_MESSAGE_MAX, type TickerInputError, type TickerSettings } from "@/lib/ticker";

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
