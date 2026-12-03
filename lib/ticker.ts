/**
 * Scrolling ticker (PAN-37): the shared settings contract. Client-safe (no server imports).
 *
 * Source of truth: `displays.ticker` (jsonb, nullable, migration 0042). It is a per-screen setting, like
 * `displays.orientation`. A screen group is only a way to pick screens: publishing to a group writes the same
 * settings onto each member screen, exactly like a playlist publish to a group.
 *
 * - null (every screen before 0042, and every new screen) means off. Off restores the full display area.
 * - The TV reads it on its normal poll (GET /api/player/state). It is not part of the content version, so a
 *   change never reloads or restarts what is playing.
 */
export type TickerSpeed = "slow" | "normal" | "fast";

export type TickerSettings = {
  enabled: boolean;
  message: string;
  speed: TickerSpeed;
  /** "#rrggbb" */
  textColor: string;
  /** "#rrggbb" */
  backgroundColor: string;
  /** ISO time of the last publish. Set by the server. */
  updatedAt?: string | null;
};

/** What GET /api/player/state sends when the ticker is on (absent when off). */
export type PlayerTicker = {
  message: string;
  speed: TickerSpeed;
  /** Scroll speed in CSS pixels per second on a screen whose shorter side is 1080 px. Scale by shortSide / 1080. */
  pixelsPerSecond: number;
  textColor: string;
  backgroundColor: string;
  /** Height of the reserved strip as a fraction of the screen's shorter side. */
  heightRatio: number;
  updatedAt: string | null;
};

export const TICKER_SPEEDS: readonly TickerSpeed[] = ["slow", "normal", "fast"] as const;
export const TICKER_PX_PER_SECOND: Record<TickerSpeed, number> = { slow: 90, normal: 150, fast: 240 };
/** Maximum message length, counted in Unicode code points ([...message].length), not UTF-16 units. */
export const TICKER_MESSAGE_MAX = 200;
/** Length of a message the way the limit counts it: Unicode code points. */
export function tickerMessageLength(message: string): number {
  return Array.from(message).length;
}
export const TICKER_HEIGHT_RATIO = 0.085;
/** Below this text/background contrast the ticker can't be read from across a room, so publishing is refused. */
export const TICKER_MIN_CONTRAST = 3;

export const TICKER_DEFAULTS: TickerSettings = {
  enabled: false,
  message: "",
  speed: "normal",
  textColor: "#ffffff",
  backgroundColor: "#111816",
};

export function isTickerSpeed(value: unknown): value is TickerSpeed {
  return value === "slow" || value === "normal" || value === "fast";
}

function hex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return null;
}

/** One line of plain text: control characters and line breaks become spaces, runs of spaces collapse. */
export function cleanTickerMessage(value: unknown): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
}

function channel(c: number) {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}
function luminance(color: string) {
  const v = hex(color) ?? "#000000";
  const r = parseInt(v.slice(1, 3), 16), g = parseInt(v.slice(3, 5), 16), b = parseInt(v.slice(5, 7), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
/** WCAG contrast ratio, 1 to 21. */
export function tickerContrast(textColor: string, backgroundColor: string): number {
  const a = luminance(textColor), b = luminance(backgroundColor);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

/** Stored jsonb (or anything) → settings. Missing or malformed means the defaults, which are off. */
export function readTicker(raw: unknown): TickerSettings | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    enabled: r.enabled === true,
    message: Array.from(cleanTickerMessage(r.message)).slice(0, TICKER_MESSAGE_MAX).join(""),
    speed: isTickerSpeed(r.speed) ? r.speed : TICKER_DEFAULTS.speed,
    textColor: hex(r.textColor) ?? TICKER_DEFAULTS.textColor,
    backgroundColor: hex(r.backgroundColor) ?? TICKER_DEFAULTS.backgroundColor,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : null,
  };
}

export type TickerInputError = "message" | "speed" | "color" | "contrast" | "shape";

/** Stable machine-readable `code` of each 400 (response shape `{ error, code }`). */
export const TICKER_ERROR_CODES: Record<TickerInputError, string> = {
  shape: "ticker_invalid",
  message: "ticker_message",
  speed: "ticker_speed",
  color: "ticker_color",
  contrast: "ticker_contrast",
};

/** A publish body's `ticker` → settings to store, or the reason it is refused. */
export function parseTickerInput(raw: unknown): { ok: true; ticker: TickerSettings } | { ok: false; error: TickerInputError } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "shape" };
  const r = raw as Record<string, unknown>;
  if (typeof r.enabled !== "boolean") return { ok: false, error: "shape" };
  const message = cleanTickerMessage(r.message ?? "");
  if (tickerMessageLength(message) > TICKER_MESSAGE_MAX) return { ok: false, error: "message" };
  if (r.enabled && !message) return { ok: false, error: "message" };
  const speed = r.speed === undefined ? TICKER_DEFAULTS.speed : r.speed;
  if (!isTickerSpeed(speed)) return { ok: false, error: "speed" };
  const textColor = r.textColor === undefined ? TICKER_DEFAULTS.textColor : hex(r.textColor);
  const backgroundColor = r.backgroundColor === undefined ? TICKER_DEFAULTS.backgroundColor : hex(r.backgroundColor);
  if (!textColor || !backgroundColor) return { ok: false, error: "color" };
  if (r.enabled && tickerContrast(textColor, backgroundColor) < TICKER_MIN_CONTRAST) return { ok: false, error: "contrast" };
  return { ok: true, ticker: { enabled: r.enabled, message, speed, textColor, backgroundColor } };
}

/** Stored settings → the player payload, or null when the TV should show no ticker (off, never set, or empty). */
export function playerTicker(raw: unknown): PlayerTicker | null {
  const t = readTicker(raw);
  if (!t || !t.enabled || !t.message) return null;
  return {
    message: t.message,
    speed: t.speed,
    pixelsPerSecond: TICKER_PX_PER_SECOND[t.speed],
    textColor: t.textColor,
    backgroundColor: t.backgroundColor,
    heightRatio: TICKER_HEIGHT_RATIO,
    updatedAt: t.updatedAt ?? null,
  };
}

/* ------------------------------------------------------------------------------------------------------------------
 * PAN-38 board ticker. A menu board can carry its own ticker, saved with the board.
 *
 * - Working copy: `ticker` inside the board document (menus.content, template and layout boards), saved by draft and
 *   publish alike, so a draft never reaches a TV. Classic full-screen boards keep only the published copy.
 * - Published copy: `menus.ticker` (jsonb, nullable, migration 0043), written on Publish (classic: every save). TVs
 *   read only this one. It is not part of the board image or the content version: a ticker-only change never
 *   re-renders the board, never swaps its image and never restarts playback.
 * - On a TV: the screen's own ticker (displays.ticker) wins when it is on. Otherwise the ticker of the board that is
 *   on screen right now. Any other slide or video (or a board without a ticker) shows no band and the full screen.
 * ------------------------------------------------------------------------------------------------------------------ */

/** What GET /api/player/state sends as `boardTickers`: board image media id → ticker (only boards whose ticker is on). */
export type PlayerBoardTickers = Record<string, PlayerTicker>;
/** At most this many boards are sent to one TV (an account has at most 100 boards). */
export const BOARD_TICKERS_MAX = 100;

/**
 * Board document `ticker` → the value to keep in the document, or undefined to leave the key out. A ticker that is
 * off with no message is dropped, so a board that never used it (every existing board and template) is unchanged.
 */
export function documentTicker(raw: unknown): TickerSettings | undefined {
  const t = readTicker(raw);
  if (!t) return undefined;
  if (!t.enabled && !t.message) return undefined;
  const { updatedAt: _ignored, ...rest } = t;
  return rest;
}

/** Same ticker, ignoring updatedAt. */
export function sameTickerSettings(a: TickerSettings | null | undefined, b: TickerSettings | null | undefined): boolean {
  const x = a ? readTicker(a) : null, y = b ? readTicker(b) : null;
  const on = (t: TickerSettings | null) => Boolean(t && (t.enabled || t.message));
  if (!on(x) && !on(y)) return true;
  if (!x || !y) return false;
  return x.enabled === y.enabled && x.message === y.message && x.speed === y.speed && x.textColor === y.textColor && x.backgroundColor === y.backgroundColor;
}

/**
 * The precedence rule (mirrors public/player.html): the screen's own ticker when it is on, else the ticker of the
 * board on screen (by its image media id), else none.
 */
export function effectiveTicker(screen: PlayerTicker | null | undefined, boards: PlayerBoardTickers | null | undefined, shownMediaId: string | null | undefined): { ticker: PlayerTicker | null; source: "screen" | "board" | null } {
  if (screen && screen.message) return { ticker: screen, source: "screen" };
  const board = shownMediaId && boards ? boards[shownMediaId] : undefined;
  if (board && board.message) return { ticker: board, source: "board" };
  return { ticker: null, source: null };
}
