import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cleanTickerMessage, parseTickerInput, playerTicker, readTicker, TICKER_MESSAGE_MAX, tickerContrast, tickerMessageLength } from "@/lib/ticker";
import { PLAYER_BUILD } from "@/lib/player-build";
import { API_MESSAGES_ES } from "@/lib/i18n/api-messages";
import { parseTickerBody, tickerInputCode, tickerInputMessage } from "@/lib/server/ticker";
import { fail } from "@/lib/server/http";
import { localizeError } from "@/lib/server/error-codes";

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

describe("PAN-37 contract polish: code points, null vs off, error codes", () => {
  it("counts the 200 limit in Unicode code points, not UTF-16 units", () => {
    const emoji200 = "😀".repeat(200); // 200 code points, 400 UTF-16 units
    expect(emoji200.length).toBe(400);
    expect(tickerMessageLength(emoji200)).toBe(200);
    expect(parseTickerInput({ enabled: true, message: emoji200 }).ok).toBe(true);
    expect(parseTickerInput({ enabled: true, message: emoji200 + "x" })).toEqual({ ok: false, error: "message" });
    const stored = readTicker({ enabled: true, message: "😀".repeat(250) });
    expect(tickerMessageLength(stored!.message)).toBe(200);
    expect(stored!.message.endsWith("😀")).toBe(true); // never cut through a surrogate pair
  });

  it("null resets (SQL null, GET null); enabled:false keeps what was sent and GET returns the object", () => {
    expect(parseTickerBody(null)).toEqual({ ticker: null });
    expect(readTicker(null)).toBeNull();
    const off = parseTickerBody({ enabled: false, message: "Keep me", speed: "fast", textColor: "#111111", backgroundColor: "#ffd84d" });
    expect(off).toEqual({ ticker: { enabled: false, message: "Keep me", speed: "fast", textColor: "#111111", backgroundColor: "#ffd84d" } });
    expect(readTicker({ ...(off as { ticker: object }).ticker, updatedAt: "2026-12-03T00:00:00.000Z" })).toMatchObject({ enabled: false, message: "Keep me", textColor: "#111111" });
    expect(playerTicker((off as { ticker: object }).ticker)).toBeNull(); // off: nothing sent to the TV
  });

  it("each 400 has a stable code in the existing { error, code } shape", async () => {
    const cases: [unknown, string][] = [
      [[], "ticker_invalid"],
      [{ enabled: "yes" }, "ticker_invalid"],
      [{ enabled: true, message: "" }, "ticker_message"],
      [{ enabled: true, message: "x".repeat(201) }, "ticker_message"],
      [{ enabled: true, message: "x", speed: "warp" }, "ticker_speed"],
      [{ enabled: true, message: "x", textColor: "red" }, "ticker_color"],
      [{ enabled: true, message: "x", textColor: "#777777", backgroundColor: "#888888" }, "ticker_contrast"],
    ];
    for (const [input, code] of cases) {
      const parsed = parseTickerBody(input);
      expect("code" in parsed).toBe(true);
      if (!("code" in parsed)) continue;
      expect(parsed.code).toBe(code);
      const res = fail(parsed.message, 400, parsed.code);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: parsed.message, code });
      // Spanish text is swapped in, the code never changes.
      const req = new Request("http://localhost/api/displays/x", { headers: { "accept-language": "es" } });
      const es = await (await localizeError(req, fail(parsed.message, 400, parsed.code))).json();
      expect(es.code).toBe(code);
      expect(es.error).not.toBe(parsed.message);
    }
    expect(new Set(["shape", "message", "speed", "color", "contrast"].map((e) => tickerInputCode(e as never))).size).toBe(5);
  });
});

describe("PAN-37 player and API wiring", () => {
  const player = readFileSync("public/player.html", "utf8");
  it("player reads ticker from every 200 poll and reserves the band", () => {
    expect(player).toContain(`var PLAYER_BUILD = '${PLAYER_BUILD}'`);
    expect(player).toContain("setTickers(data.ticker || null, data.boardTickers || null)"); // PAN-38: plus the board tickers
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
