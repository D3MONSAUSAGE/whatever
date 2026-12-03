import { db } from "@/lib/server/supabase";
import { isMissingSchema } from "@/lib/server/schema";
import { parseTickerInput, TICKER_MESSAGE_MAX, type TickerInputError, type TickerSettings } from "@/lib/ticker";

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

export function parseTickerBody(raw: unknown): { ticker: TickerSettings } | { message: string } {
  const parsed = parseTickerInput(raw);
  if (!parsed.ok) return { message: tickerInputMessage(parsed.error) };
  return { ticker: parsed.ticker };
}

/**
 * Writes the same ticker onto exactly these active screens of the account (and no others). It touches only
 * displays.ticker: content_version, assignments and playback are left alone, so TVs pick it up on their next
 * poll without reloading what they play.
 */
export async function writeTicker(accountId: string, displayIds: string[], ticker: TickerSettings) {
  if (!displayIds.length) return { ok: true as const, ids: [] as string[], ticker };
  const stored: TickerSettings = { ...ticker, updatedAt: new Date().toISOString() };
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
