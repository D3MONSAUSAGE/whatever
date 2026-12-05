"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, type DisplayItem, type ScreenGroupItem } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { ColorField } from "@/components/color-field";
import {
  cleanTickerMessage, readTicker, TICKER_DEFAULTS, TICKER_HEIGHT_RATIO, TICKER_MESSAGE_MAX, TICKER_MIN_CONTRAST, tickerMessageLength,
  TICKER_PX_PER_SECOND, TICKER_SPEEDS, tickerContrast, type TickerSettings, type TickerSpeed,
} from "@/lib/ticker";

/**
 * PAN-37 scrolling ticker editor. Settings live on each screen (displays.ticker). From a screen it publishes to that
 * screen or to one existing group; from a group, to every screen in it. Nothing reaches a TV until Publish.
 */
type Target = { kind: "screen"; display: DisplayItem; groups: ScreenGroupItem[] } | { kind: "group"; groupId: string; members: DisplayItem[] };

const sameTicker = (a: TickerSettings | null, b: TickerSettings | null) => {
  const x = a ?? TICKER_DEFAULTS, y = b ?? TICKER_DEFAULTS;
  return x.enabled === y.enabled && x.message === y.message && x.speed === y.speed && x.textColor === y.textColor && x.backgroundColor === y.backgroundColor;
};

export function ScreenTicker({ target, onChanged, onMessage, preview = false, hidePreview = false, onDraftChange }: {
  target: Target;
  onChanged: () => void;
  onMessage: (text: string, error?: boolean) => void;
  preview?: boolean;
  /** When true, skip the inline preview (the screen page shows one preview in the right panel instead). */
  hidePreview?: boolean;
  onDraftChange?: (state: { ticker: TickerSettings | null; unsaved: boolean }) => void;
}) {
  const t = useT();
  const members = target.kind === "screen" ? [target.display] : target.members;
  const saved = members.map((display) => readTicker(display.ticker));
  const mixed = saved.length > 1 && saved.some((item) => !sameTicker(item, saved[0]));
  const start: TickerSettings = saved[0] ?? TICKER_DEFAULTS;
  const [draft, setDraft] = useState<TickerSettings>(start);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [to, setTo] = useState<string>("screen");
  // Follow the published settings until the owner starts editing.
  const startKey = JSON.stringify([start.enabled, start.message, start.speed, start.textColor, start.backgroundColor]);
  useEffect(() => { if (!touched) setDraft(start); }, [startKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const message = cleanTickerMessage(draft.message);
  const contrast = tickerContrast(draft.textColor, draft.backgroundColor);
  const lowContrast = contrast < TICKER_MIN_CONTRAST;
  const length = tickerMessageLength(message);
  const tooLong = length > TICKER_MESSAGE_MAX;
  const needMessage = draft.enabled && !message;
  const dirty = !sameTicker({ ...draft, message }, start) || mixed;
  const liveTicker = draft.enabled && message ? { ...draft, message } : null;
  const unsaved = dirty && touched;
  useEffect(() => { onDraftChange?.({ ticker: liveTicker, unsaved }); },
    // liveTicker is recreated each render; depend on the fields the preview actually uses.
    [draft.enabled, message, draft.speed, draft.textColor, draft.backgroundColor, unsaved, onDraftChange]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickedGroup = target.kind === "screen" && to !== "screen" ? target.groups.find((group) => group.id === to) ?? null : null;
  const anyOn = saved.some((item) => item?.enabled && item.message);
  const canPublish = !preview && !busy && !tooLong && !(draft.enabled && (needMessage || lowContrast)) && (dirty || Boolean(pickedGroup)) && (draft.enabled || anyOn || Boolean(pickedGroup) || mixed);

  function edit(patch: Partial<TickerSettings>) {
    setTouched(true);
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function publish() {
    if (!canPublish) return;
    setBusy(true);
    const ticker = { enabled: draft.enabled, message, speed: draft.speed, textColor: draft.textColor, backgroundColor: draft.backgroundColor };
    try {
      if (target.kind === "group") {
        await api(`/api/screen-groups/${target.groupId}/settings`, { method: "POST", body: JSON.stringify({ ticker }) });
      } else if (pickedGroup) {
        await api(`/api/screen-groups/${pickedGroup.id}/settings`, { method: "POST", body: JSON.stringify({ ticker }) });
      } else {
        await api(`/api/displays/${target.display.id}`, { method: "PATCH", body: JSON.stringify({ ticker }) });
      }
      onMessage(t(draft.enabled ? "ticker.published" : "ticker.turnedOff"));
      setTouched(false);
      onChanged();
    } catch (err) {
      onMessage((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  }

  const portrait = target.kind === "screen" ? target.display.orientation === "portrait" : members.length > 0 && members.every((m) => m.orientation === "portrait");
  const image = target.kind === "screen" ? (target.display.boardPreviewUrl || target.display.media?.url || target.display.playlist?.url || null) : null;
  const idBase = target.kind === "screen" ? `ticker-${target.display.id}` : `ticker-group-${target.groupId}`;

  return (
    <div className="mt-4 border-t border-line pt-4 grid gap-3" data-testid="screen-ticker">
      <div>
        <h3 className="font-semibold">{t("ticker.title")}</h3>
        <p className="text-sm text-muted mt-1">{t("ticker.lede")}</p>
        <p className="text-sm mt-1" data-testid="ticker-status">
          {mixed ? t("ticker.statusMixed") : start.enabled && start.message ? t("ticker.statusOn", { message: start.message }) : t("ticker.statusOff")}
        </p>
      </div>
      <TickerFields value={draft} onChange={edit} idBase={idBase} />
      {hidePreview ? null : (
        <div>
          <p className="text-sm font-semibold">{t("ticker.preview")}</p>
          <p className="text-xs text-muted">{t("ticker.previewNote")}</p>
          <TickerPreview ticker={liveTicker} image={image} portrait={portrait} />
        </div>
      )}
      {target.kind === "screen" ? (
        target.groups.length ? (
          <label className="grid gap-1 text-sm">
            <span className="font-semibold">{t("ticker.target")}</span>
            <select className="field w-full min-h-11" value={to} onChange={(e) => setTo(e.target.value)} data-testid="ticker-target">
              <option value="screen">{t("ticker.thisScreen")}</option>
              {target.groups.map((group) => (
                <option key={group.id} value={group.id}>{t("ticker.groupOption", { name: group.name, n: group.displayIds.length })}</option>
              ))}
            </select>
          </label>
        ) : null
      ) : (
        <p className="text-sm"><span className="font-semibold">{t("ticker.target")}:</span> {t("ticker.groupTarget", { n: members.length })}</p>
      )}
      {dirty && touched ? <p className="text-xs text-muted">{t("ticker.unsaved")}</p> : null}
      <div>
        <button type="button" className="btn btn-primary min-h-11" disabled={!canPublish} onClick={() => { void publish(); }} data-testid="ticker-publish">
          {busy ? t("ticker.publishing") : t(draft.enabled ? "ticker.publish" : "ticker.publishOff")}
        </button>
      </div>
    </div>
  );
}

/**
 * The ticker controls (on/off, message with its code-point counter, speed, the two colors and the readability
 * warnings). Shared by a screen's ticker (above) and a board's ticker in the board editor (PAN-38).
 */
export function TickerFields({ value: draft, onChange: edit, idBase }: { value: TickerSettings; onChange: (patch: Partial<TickerSettings>) => void; idBase: string }) {
  const t = useT();
  const message = cleanTickerMessage(draft.message);
  const lowContrast = tickerContrast(draft.textColor, draft.backgroundColor) < TICKER_MIN_CONTRAST;
  const length = tickerMessageLength(message);
  const tooLong = length > TICKER_MESSAGE_MAX;
  const needMessage = draft.enabled && !message;
  return (
    <>
        <label className="flex items-center gap-2 min-h-11 text-sm font-semibold">
          <input type="checkbox" className="size-4" checked={draft.enabled} onChange={(e) => edit({ enabled: e.target.checked })} data-testid="ticker-enabled" />
          {t("ticker.on")}
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-semibold">{t("ticker.message")}</span>
          <input className="field w-full min-h-11" id={`${idBase}-message`} value={draft.message}
            placeholder={t("ticker.messagePlaceholder")} onChange={(e) => edit({ message: e.target.value })} data-testid="ticker-message" />
          <span className={`text-xs text-right ${tooLong ? "text-danger" : "text-muted"}`} data-testid="ticker-count">{t("ticker.count", { n: length, max: TICKER_MESSAGE_MAX })}</span>
        </label>
        <fieldset className="grid gap-2">
          <legend className="text-sm font-semibold mb-1">{t("ticker.speed")}</legend>
          <div className="flex flex-wrap gap-2">
            {TICKER_SPEEDS.map((speed) => (
              <label key={speed} className={`flex items-center gap-2 rounded-xl border px-3 min-h-11 cursor-pointer text-sm ${draft.speed === speed ? "border-ink font-semibold" : "border-line"}`}>
                <input type="radio" className="size-4" name={`${idBase}-speed`} value={speed} checked={draft.speed === speed}
                  onChange={() => edit({ speed: speed as TickerSpeed })} data-testid={`ticker-speed-${speed}`} />
                {t(speed === "slow" ? "ticker.speedSlow" : speed === "fast" ? "ticker.speedFast" : "ticker.speedNormal")}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-4" data-testid="ticker-colors">
          <ColorField label={t("ticker.textColor")} value={draft.textColor} fallback={TICKER_DEFAULTS.textColor} onChange={(textColor) => edit({ textColor })} />
          <ColorField label={t("ticker.backgroundColor")} value={draft.backgroundColor} fallback={TICKER_DEFAULTS.backgroundColor} onChange={(backgroundColor) => edit({ backgroundColor })} />
        </div>
        {draft.enabled && lowContrast ? <p className="note-warn text-sm" role="status" data-testid="ticker-contrast">{t("ticker.lowContrast")}</p> : null}
        {needMessage ? <p className="text-sm text-danger" role="status">{t("ticker.needMessage")}</p> : null}
    </>
  );
}

/** Why a ticker can't be published yet, or null when it can (same rules as the server, lib/ticker.ts). */
export function tickerProblem(draft: TickerSettings): "message" | "contrast" | null {
  const message = cleanTickerMessage(draft.message);
  if (tickerMessageLength(message) > TICKER_MESSAGE_MAX) return "message";
  if (!draft.enabled) return null;
  if (!message) return "message";
  if (tickerContrast(draft.textColor, draft.backgroundColor) < TICKER_MIN_CONTRAST) return "contrast";
  return null;
}

/** Band height and overscan padding for a frame of this size: the same proportions as the TV (public/player.html). */
export function tickerReserve(width: number, height: number, minBand = 8) {
  const short = Math.min(width, height) || 1;
  const band = Math.max(minBand, Math.round(short * TICKER_HEIGHT_RATIO));
  const pad = Math.round(height * 0.025);
  return { short, band, pad, reserve: band + pad };
}

/** The scrolling strip itself, pinned to the bottom of a positioned frame `width` px wide. */
export function TickerStrip({ ticker, width, short, band, reserve }: { ticker: TickerSettings; width: number; short: number; band: number; reserve: number }) {
  const unit = useRef<HTMLSpanElement>(null);
  const [unitW, setUnitW] = useState(0);
  useLayoutEffect(() => { setUnitW(unit.current?.offsetWidth ?? 0); }, [ticker.message, band]);
  const text = `${ticker.message}\u00a0\u00a0\u00a0\u2022\u00a0\u00a0\u00a0`;
  const copies = unitW > 0 ? Math.max(2, Math.ceil(width / unitW) + 1) : 2;
  const pps = TICKER_PX_PER_SECOND[ticker.speed] * (short / 1080);
  const duration = unitW > 0 ? Math.max(1, (unitW * copies) / pps) : 10;
  return (
    <div className="absolute inset-x-0 bottom-0 overflow-hidden" style={{ height: reserve, background: ticker.backgroundColor }} data-testid="ticker-band">
      <div className="pk-ticker-track absolute left-0 top-0 whitespace-nowrap font-bold"
        style={{ color: ticker.textColor, fontSize: Math.round(band * 0.56), lineHeight: `${band}px`, height: band, animationDuration: `${duration}s` }}>
        <span ref={unit} className="inline-block">{text}</span>
        {Array.from({ length: copies * 2 - 1 }, (_, i) => <span key={i} className="inline-block" aria-hidden>{text}</span>)}
      </div>
    </div>
  );
}

function useBoxSize<T extends HTMLElement>(deps: unknown[]) {
  const box = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { box, size };
}

/**
 * PAN-38: the board editor's live TV preview with the board's ticker. Like the TV, the board is fitted (never
 * stretched) into the area above the reserved band. With no ticker it renders `children` exactly as before.
 * `className` carries the board's own frame classes (tpl-board, is-portrait, tpl-tv) so the frame keeps its size.
 */
export function TickerFrame({ ticker, className, style, fill = false, children }: { ticker: TickerSettings | null; className: string; style?: React.CSSProperties; fill?: boolean; children: React.ReactNode }) {
  const { box, size } = useBoxSize<HTMLDivElement>([Boolean(ticker)]);
  if (!ticker) return <>{children}</>;
  const { short, band, reserve } = tickerReserve(size.w, size.h);
  const scale = size.h > 0 ? Math.max(0.5, (size.h - reserve) / size.h) : 0.89;
  // `fill` (PAN-40): the board is drawn on the shape of the area above the band, so it takes the full width and
  // exactly the height the band leaves, with no bars. Otherwise it is fitted with its own shape (classic boards).
  const place = fill ? { left: 0, width: "100%" } : { left: `${((1 - scale) / 2) * 100}%`, width: `${scale * 100}%` };
  return (
    <div ref={box} className={className} style={style} data-testid="tpl-ticker-frame" data-reserve={reserve} data-fill={fill ? "1" : "0"}>
      <div className="absolute top-0" style={place}>{children}</div>
      {size.w > 0 ? <TickerStrip ticker={ticker} width={size.w} short={short} band={band} reserve={reserve} /> : null}
    </div>
  );
}

/** Same proportions as the TV (public/player.html): the picture is fitted above a reserved band, never under it. */
export function TickerPreview({ ticker, image, portrait, className, empty }: {
  ticker: TickerSettings | null; image: string | null; portrait: boolean; className?: string; empty?: string;
}) {
  const { box, size } = useBoxSize<HTMLDivElement>([ticker?.message, ticker?.speed, portrait]);
  const { short, band, reserve: full } = tickerReserve(size.w, size.h);
  const reserve = ticker ? full : 0;
  const frame = className ?? `relative mt-2 bg-ink rounded-xl overflow-hidden ${portrait ? "aspect-[9/16] max-h-96" : "aspect-video"}`;
  return (
    <div ref={box} className={frame} data-testid="ticker-preview" data-orientation={portrait ? "portrait" : "landscape"} data-reserve={reserve}>
      <div className="absolute inset-x-0 top-0 grid place-items-center" style={{ bottom: reserve }}>
        {image ? <img src={image} alt="" className="w-full h-full object-contain" /> : empty ? <span className="text-sm text-white/70 px-4 text-center">{empty}</span> : null}
      </div>
      {ticker ? <TickerStrip ticker={ticker} width={size.w} short={short} band={band} reserve={reserve} /> : null}
    </div>
  );
}
