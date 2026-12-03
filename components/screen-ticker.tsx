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

export function ScreenTicker({ target, onChanged, onMessage, preview = false }: {
  target: Target;
  onChanged: () => void;
  onMessage: (text: string, error?: boolean) => void;
  preview?: boolean;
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
      <div>
        <p className="text-sm font-semibold">{t("ticker.preview")}</p>
        <p className="text-xs text-muted">{t("ticker.previewNote")}</p>
        <TickerPreview ticker={draft.enabled && message ? { ...draft, message } : null} image={image} portrait={portrait} />
      </div>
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

/** Same proportions as the TV (public/player.html): the picture is fitted above a reserved band, never under it. */
export function TickerPreview({ ticker, image, portrait }: { ticker: TickerSettings | null; image: string | null; portrait: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const unit = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, unitW: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight, unitW: unit.current?.offsetWidth ?? 0 });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ticker?.message, ticker?.speed, portrait]);
  const short = Math.min(size.w, size.h) || 1;
  const band = ticker ? Math.max(8, Math.round(short * TICKER_HEIGHT_RATIO)) : 0;
  const pad = ticker ? Math.round(size.h * 0.025) : 0;
  const reserve = band + pad;
  const text = ticker ? `${ticker.message}\u00a0\u00a0\u00a0\u2022\u00a0\u00a0\u00a0` : "";
  const copies = size.unitW > 0 ? Math.max(2, Math.ceil(size.w / size.unitW) + 1) : 2;
  const pps = ticker ? TICKER_PX_PER_SECOND[ticker.speed] * (short / 1080) : 1;
  const duration = size.unitW > 0 ? Math.max(1, (size.unitW * copies) / pps) : 10;
  return (
    <div ref={box} className={`relative mt-2 bg-ink rounded-xl overflow-hidden ${portrait ? "aspect-[9/16] max-h-96" : "aspect-video"}`}
      data-testid="ticker-preview" data-reserve={reserve}>
      <div className="absolute inset-x-0 top-0 grid place-items-center" style={{ bottom: reserve }}>
        {image ? <img src={image} alt="" className="w-full h-full object-contain" /> : null}
      </div>
      {ticker ? (
        <div className="absolute inset-x-0 bottom-0 overflow-hidden" style={{ height: reserve, background: ticker.backgroundColor }}>
          <div className="pk-ticker-track absolute left-0 top-0 whitespace-nowrap font-bold"
            style={{ color: ticker.textColor, fontSize: Math.round(band * 0.56), lineHeight: `${band}px`, height: band, animationDuration: `${duration}s` }}>
            <span ref={unit} className="inline-block">{text}</span>
            {Array.from({ length: copies * 2 - 1 }, (_, i) => <span key={i} className="inline-block" aria-hidden>{text}</span>)}
          </div>
        </div>
      ) : null}
    </div>
  );
}
