import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanTickerMessage, parseTickerInput, playerTicker, readTicker, TICKER_MESSAGE_MAX, tickerContrast } from "@/lib/ticker";
import { PLAYER_BUILD } from "@/lib/player-build";
import { API_MESSAGES_ES } from "@/lib/i18n/api-messages";
import { tickerInputMessage } from "@/lib/server/ticker";

describe("PAN-37 ticker settings", () => {
  it("is off for screens that never set it", () => {
    expect(readTicker(null)).toBeNull();
    expect(playerTicker(null)).toBeNull();
    expect(playerTicker(undefined)).toBeNull();
    expect(playerTicker({ enabled: false, message: "Hi" })).toBeNull();
    expect(playerTicker({ enabled: true, message: "" })).toBeNull();
  });

  it("accepts a valid ticker and fills defaults", () => {
    const parsed = parseTickerInput({ enabled: true, message: "  Happy\nhour  3-6 " });
    expect(parsed).toEqual({ ok: true, ticker: { enabled: true, message: "Happy hour 3-6", speed: "normal", textColor: "#ffffff", backgroundColor: "#111816" } });
  });

  it("refuses bad input", () => {
    expect(parseTickerInput(null)).toEqual({ ok: false, error: "shape" });
    expect(parseTickerInput({ enabled: "yes" })).toEqual({ ok: false, error: "shape" });
    expect(parseTickerInput({ enabled: true, message: "" })).toEqual({ ok: false, error: "message" });
    expect(parseTickerInput({ enabled: true, message: "x".repeat(TICKER_MESSAGE_MAX + 1) })).toEqual({ ok: false, error: "message" });
    expect(parseTickerInput({ enabled: true, message: "x", speed: 300 })).toEqual({ ok: false, error: "speed" });
    expect(parseTickerInput({ enabled: true, message: "x", textColor: "red" })).toEqual({ ok: false, error: "color" });
    expect(parseTickerInput({ enabled: true, message: "x", textColor: "#777777", backgroundColor: "#888888" })).toEqual({ ok: false, error: "contrast" });
    // Off may be saved with an empty message or low contrast; it shows nothing.
    expect(parseTickerInput({ enabled: false, message: "", textColor: "#777777", backgroundColor: "#888888" }).ok).toBe(true);
  });

  it("player payload carries units", () => {
    expect(playerTicker({ enabled: true, message: "Hi", speed: "fast", textColor: "#FFF", backgroundColor: "#000000", updatedAt: "2026-12-02T00:00:00.000Z" }))
      .toEqual({ message: "Hi", speed: "fast", pixelsPerSecond: 240, textColor: "#ffffff", backgroundColor: "#000000", heightRatio: 0.085, updatedAt: "2026-12-02T00:00:00.000Z" });
  });

  it("contrast and cleaning", () => {
    expect(tickerContrast("#ffffff", "#000000")).toBe(21);
    expect(cleanTickerMessage("a\u0000b\tc")).toBe("a b c");
  });

  it("every ticker error has Spanish", () => {
    for (const e of ["shape", "message", "speed", "color", "contrast"] as const) expect(API_MESSAGES_ES[tickerInputMessage(e)]).toBeTruthy();
  });
});

describe("PAN-37 player and API wiring", () => {
  const player = readFileSync("public/player.html", "utf8");
  it("player reads ticker from every 200 poll and reserves the band", () => {
    expect(player).toContain(`var PLAYER_BUILD = '${PLAYER_BUILD}'`);
    expect(player).toContain("setTicker(data.ticker || null)");
    expect(player).toMatch(/sh = \(window\.innerHeight \|\| 720\) - tickerReservePx/);
    expect(player).toContain("unit.textContent = tickerData.message");
    expect(player).not.toContain("innerHTML = tickerData");
  });
  it("state route sends ticker only when on, outside the content version", () => {
    const route = readFileSync("app/api/player/state/route.ts", "utf8");
    expect(route).toContain("if (ticker) extra.ticker = ticker;");
  });
  it("migration is additive", () => {
    const sql = readFileSync("supabase/migrations/0042_display_ticker.sql", "utf8").replace(/--.*$/gm, "");
    expect(sql).toMatch(/add column if not exists ticker jsonb/);
    expect(sql).not.toMatch(/\bdrop\b|\bdelete\b|\btruncate\b|\bupdate\b/i);
  });
  it("playlist publish does not take a ticker", () => {
    expect(readFileSync("app/api/displays/publish/route.ts", "utf8")).not.toContain("ticker");
  });
});
