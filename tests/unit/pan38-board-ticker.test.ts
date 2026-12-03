import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { documentTicker, effectiveTicker, playerTicker, sameTickerSettings, type PlayerTicker } from "@/lib/ticker";
import { parseLayout, sampleLayout } from "@/lib/layout-studio";
import { PLAYER_BUILD } from "@/lib/player-build";
import { en } from "@/lib/i18n/en";
import { es } from "@/lib/i18n/es";
import { MAIN_NAV, MENU_BOARDS_HREF } from "@/lib/content-nav";

const T = { enabled: true, message: "Two tacos $5", speed: "fast", textColor: "#ffffff", backgroundColor: "#000000" };

describe("PAN-38 board ticker contract", () => {
  it("keeps a ticker in the board document only when it is in use", () => {
    expect(documentTicker(undefined)).toBeUndefined();
    expect(documentTicker({ enabled: false, message: "" })).toBeUndefined();
    expect(documentTicker({ enabled: false, message: "Saved for later" })).toMatchObject({ enabled: false, message: "Saved for later" });
    expect(documentTicker({ ...T, updatedAt: "x" })).toEqual(T);
  });

  it("parseLayout keeps it, and boards and templates without one parse exactly as before", () => {
    const plain = sampleLayout("two-column");
    const before = parseLayout(plain);
    expect(before.ok && "ticker" in before.value).toBe(false);
    const withIt = parseLayout({ ...plain, ticker: T });
    expect(withIt.ok && withIt.value.ticker).toEqual(T);
    // Lenient on stored data: a malformed ticker never makes a stored board unreadable.
    const odd = parseLayout({ ...plain, ticker: "nope" });
    expect(odd.ok && "ticker" in odd.value).toBe(false);
  });

  it("precedence: the screen's ticker, else the board on screen, else none", () => {
    const screen = playerTicker({ ...T, message: "Screen" }) as PlayerTicker;
    const board = playerTicker(T) as PlayerTicker;
    expect(effectiveTicker(screen, { m1: board }, "m1")).toEqual({ ticker: screen, source: "screen" });
    expect(effectiveTicker(null, { m1: board }, "m1")).toEqual({ ticker: board, source: "board" });
    expect(effectiveTicker(null, { m1: board }, "video-2")).toEqual({ ticker: null, source: null });
    expect(effectiveTicker(null, null, "m1")).toEqual({ ticker: null, source: null });
  });

  it("compares settings without updatedAt, treating unused as equal to none", () => {
    expect(sameTickerSettings(null, { enabled: false, message: "", speed: "normal", textColor: "#ffffff", backgroundColor: "#111816" })).toBe(true);
    expect(sameTickerSettings({ ...T, updatedAt: "a" } as never, { ...T, updatedAt: "b" } as never)).toBe(true);
    expect(sameTickerSettings(T as never, { ...T, message: "x" } as never)).toBe(false);
  });
});

describe("PAN-38 player wiring", () => {
  const player = readFileSync("public/player.html", "utf8");
  it("switches the band with the slide and keeps the screen's ticker first", () => {
    expect(player).toContain(`var PLAYER_BUILD = '${PLAYER_BUILD}'`);
    expect(player).toContain("setTickers(data.ticker || null, data.boardTickers || null)");
    expect(player).toContain("if (screenTicker) { tickerSource = 'screen'; setTicker(screenTicker); }");
    expect(player).toMatch(/noteShown\(item\.mediaId\);[\s\S]{0,700}swapTo\(src, playlist\.transition === 'fade', item\.mediaId, justLoaded\);/);
    expect(player).toMatch(/noteShown\(item\.mediaId\);\n\s+showVideo\(v\);/);
    expect(player).toMatch(/noteShown\(d\.mediaId\);\n\s+swapTo\(src, false, d\.mediaId, true\);/);
    expect(player).toContain("setTickers(readJsonKey(TICKER_KEY), readJsonKey(BOARD_TICKERS_KEY))");
  });
  it("the poll route sends boardTickers only when the screen's ticker is off", () => {
    const route = readFileSync("app/api/player/state/route.ts", "utf8");
    expect(route).toContain("if (!ticker && sync.accountId) {");
    expect(route).toContain("if (boards) extra.boardTickers = boards;");
  });
  it("the editor preview shows the band and the ticker is saved with the board", () => {
    const editor = readFileSync("components/menu-templates.tsx", "utf8");
    expect(editor).toContain("<TickerFrame ticker={tickerShown}");
    expect(editor).toContain("parseLayout(withTicker(override ?? doc))");
    expect(editor).toContain('data-testid="tpl-ticker"');
  });
});

describe("PAN-38 rename: Digital Boards (labels only)", () => {
  it("renames the section in English and Spanish and keeps the route", () => {
    expect(en["dash.nav.menus"]).toBe("Digital Boards");
    expect(es["dash.nav.menus"]).toBe("Letreros digitales");
    expect(en["dash.nav.menusShort"]).toBe("Boards");
    expect(es["dash.nav.menusShort"]).toBe("Letreros");
    expect(en["tpl.back"]).toBe("Digital Boards");
    expect(es["tpl.back"]).toBe("Letreros digitales");
    expect(MENU_BOARDS_HREF).toBe("/dashboard/media/menus");
    expect(MAIN_NAV[1]).toMatchObject({ href: "/dashboard/media/menus", label: "Digital Boards", labelKey: "dash.nav.menus" });
    for (const key of ["tpl.tickerTitle", "tpl.tickerLede", "tpl.tickerNote"] as const) {
      expect(en[key]).toBeTruthy();
      expect(es[key]).toBeTruthy();
    }
  });

  it("the production classic editor offers the ticker, previews the band and saves ticker-only changes alone", () => {
    const src = readFileSync("components/classic-editor.tsx", "utf8");
    expect(src).toContain("<TickerFields value={ticker} onChange={editTicker}");
    expect(src).toContain("<TickerFrame ticker={tickerShown}");
    expect(src).toContain("JSON.stringify({ ticker: tickerSaved })");
    expect(src).toContain("hasUnsavedEdits(current, baseline.current) || tickerChanged");
    const boards = readFileSync("components/menu-boards.tsx", "utf8");
    expect(boards).toContain("ticker: menu.ticker ?? null");
  });

  it("a poll answer without boardTickers clears the board map and its saved copy (no stale cache)", () => {
    const player = readFileSync("public/player.html", "utf8");
    const start = player.indexOf("function saveKey(name, value)");
    const end = player.indexOf("// What is on screen now");
    const block = player.slice(start, end) + "\n" + player.slice(player.indexOf("function tickerColor"), player.indexOf("// PAN-38 board ticker: `boardTickers`"));
    const storage = new Map<string, string>();
    const calls: string[] = [];
    const run = new Function("window", "writeJsonKey", "refreshTicker", "calls",
      `var TICKER_KEY='pekko_ticker', BOARD_TICKERS_KEY='pekko_board_tickers', screenTicker=null, boardTickers=null;
       ${block}
       return { poll: function (d) { setTickers(d.ticker || null, d.boardTickers || null); }, state: function () { return { screenTicker: screenTicker, boardTickers: boardTickers }; } };`);
    const api = run(
      { localStorage: { removeItem: (k: string) => { storage.delete(k); } } },
      (k: string, v: unknown) => { storage.set(k, JSON.stringify(v)); },
      () => { calls.push("refresh"); },
      calls,
    ) as { poll: (d: Record<string, unknown>) => void; state: () => { screenTicker: unknown; boardTickers: Record<string, unknown> | null } };
    const board = { message: "Two tacos $5", speed: "normal", textColor: "#ffffff", backgroundColor: "#000000" };
    api.poll({ boardTickers: { m1: board } });
    expect(Object.keys(api.state().boardTickers ?? {})).toEqual(["m1"]);
    expect(storage.has("pekko_board_tickers")).toBe(true);
    // The next answer has no boardTickers (the board's ticker was turned off): map and saved copy are gone.
    api.poll({});
    expect(api.state().boardTickers).toBeNull();
    expect(storage.has("pekko_board_tickers")).toBe(false);
    // The same for the screen's own ticker.
    api.poll({ ticker: board });
    expect(storage.has("pekko_ticker")).toBe(true);
    api.poll({});
    expect(api.state().screenTicker).toBeNull();
    expect(storage.has("pekko_ticker")).toBe(false);
    expect(calls.length).toBe(4); // every answer refreshes the band
  });
});
