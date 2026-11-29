/**
 * Browser side of the Meta Pixel + Conversions API (docs/META_TRACKING.md). Every function is a no-op unless the
 * server rendered <MetaConsent> (a META_*_ENABLED flag is "true") AND the visitor clicked Allow AND the browser sends
 * no GPC/DNT AND it is not internal/test traffic. Nothing here loads Meta's script before that.
 *
 * Flow per event (spec §3.3): POST /api/meta/event {event_name, event_id, event_source_url, custom} → the server
 * re-checks everything and sends the Conversions API copy → only on {accepted:true} does the browser fire
 * fbq(track|trackCustom, name, params, {eventID}) with the SAME id, so Meta deduplicates the pair.
 */
import {
  CONSENT_COOKIE, CONSENT_MAX_AGE_S, META_EVENTS, META_PIXEL_ID, MENU_COMPLETED, consentValue, customization, filterCustom,
  LDU, fbclidOf, isAllowedPixelId, isBannerPath, isMetaPagePath, isQaUrl, metaEventId, parseConsent, readCookie,
  type ConsentState, type CustomData, type DocLike, type FinishAction, type MetaEventName, type MetaFlags,
} from "@/lib/meta/shared";

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue?: unknown[]; loaded?: boolean; version?: string; push?: unknown; disablePushState?: boolean; allowDuplicatePageViews?: boolean };
declare global { interface Window { fbq?: Fbq; _fbq?: Fbq } }

let flags: MetaFlags | null = null;

/** Called once by <MetaConsent> (rendered only when a flag is on). Until then everything stays off. */
export function configureMeta(f: MetaFlags | null): void {
  flags = f && (f.pixel || f.capi) && isAllowedPixelId(META_PIXEL_ID) ? f : null;
  if (flags && typeof location !== "undefined" && !landing) {
    // The ad click id of the page this tab landed on, kept in memory only (no storage, no cookie) until the visitor
    // chooses. If they allow marketing cookies later on another page of the same visit, it becomes _fbc then.
    const id = fbclidOf(location.href);
    if (id) landing = { fbclid: id, at: Date.now() };
  }
}
let landing: { fbclid: string; at: number } | null = null;
export function metaConfigured(): boolean {
  return flags !== null;
}

// ---------------------------------------------------------------- privacy signals and exclusions

export function privacySignal(): boolean {
  if (typeof navigator === "undefined") return true;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1" || nav.msDoNotTrack === "1";
}
/** Same mark as lib/conversion-events.ts: a browser where a staff/developer account signed in never counts. */
function internalBrowser(): boolean {
  try { return localStorage.getItem("pekko_internal") === "1"; } catch { return true; }
}
function signedInSession(): { accessToken: string } | null {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) ?? "";
      if (!/^sb-.+-auth-token$/.test(k)) continue;
      const v = JSON.parse(localStorage.getItem(k) ?? "null") as { access_token?: unknown } | null;
      return typeof v?.access_token === "string" ? { accessToken: v.access_token } : { accessToken: "" };
    }
  } catch { /* storage blocked */ }
  return null;
}
/** QA links (utm_campaign=pekko-qa-…) never reach Meta in Production; the server enforces it too. */
function qaVisit(): boolean {
  if (isQaUrl(location.href)) { try { sessionStorage.setItem("pk_meta_qa", "1"); } catch { /* */ } return true; }
  try { return sessionStorage.getItem("pk_meta_qa") === "1"; } catch { return false; }
}

// ---------------------------------------------------------------- consent

export function readConsent(): ConsentState {
  if (typeof document === "undefined") return "unset";
  return parseConsent(readCookie(document.cookie, CONSENT_COOKIE));
}

function cookieAttrs(maxAge: number): string {
  return `; Path=/; Max-Age=${maxAge}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}

/** Saves the visitor's choice. Withdrawing deletes Meta's cookies and reloads so the Pixel is gone from the page. */
export function setConsent(state: "granted" | "denied"): void {
  const before = readConsent();
  document.cookie = `${CONSENT_COOKIE}=${consentValue(state)}${cookieAttrs(CONSENT_MAX_AGE_S)}`;
  if (state === "granted") ensureFbCookies();
  if (state === "denied") {
    const host = location.hostname;
    const domains = ["", host, `.${host}`, `.${host.split(".").slice(-2).join(".")}`];
    for (const name of ["_fbp", "_fbc"]) for (const d of domains) {
      document.cookie = `${name}=; Path=/; Max-Age=0${d ? `; Domain=${d}` : ""}`;
    }
    if (before === "granted" || window.fbq) location.reload();
  }
}

// ---------------------------------------------------------------- _fbp / _fbc

const FB_COOKIE_MAX_AGE_S = 90 * 24 * 60 * 60;

/**
 * Writes a Meta cookie the way fbevents.js does: on the highest domain the browser accepts (".pekkotv.com", or the exact
 * host where the parent is a public suffix such as vercel.app), so the Pixel and this code see ONE cookie, not two.
 * The write is verified by reading it back; a rejected Domain falls through to the next candidate.
 */
function writeFbCookie(name: string, value: string): void {
  const host = location.hostname;
  const labels = host.split(".");
  const ip = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
  const domains: string[] = [];
  if (!ip && labels.length > 1) for (let n = 2; n <= labels.length; n++) domains.push(`.${labels.slice(-n).join(".")}`);
  domains.push("");
  for (const d of domains) {
    document.cookie = `${name}=${value}${cookieAttrs(FB_COOKIE_MAX_AGE_S)}${d ? `; Domain=${d}` : ""}`;
    if (readCookie(document.cookie, name) === value) return;
  }
}

function randomDigits(): string {
  const a = new Uint32Array(1);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(a);
  else a[0] = Math.floor(Math.random() * 4294967296);
  return String(a[0]).padStart(10, "0");
}

/**
 * After consent only. The Conversions API copy of the very first event of a visit used to leave without `fbp`: the server
 * copy is requested BEFORE fbevents.js has loaded and created _fbp. So, in Meta's documented format (fb.1.<ms>.<random>)
 * we create _fbp ourselves when it is missing (fbevents.js then reuses the existing cookie, so browser and server share
 * one value), and turn the landing page's fbclid into _fbc (fb.1.<ms>.<fbclid>, case kept) when no _fbc exists yet.
 */
export function ensureFbCookies(): void {
  if (typeof document === "undefined") return;
  if (!readCookie(document.cookie, "_fbp")) writeFbCookie("_fbp", `fb.1.${Date.now()}.${randomDigits()}`);
  if (landing && !readCookie(document.cookie, "_fbc")) writeFbCookie("_fbc", `fb.1.${landing.at}.${landing.fbclid}`);
}

/** Every rule that must hold before anything Meta happens in this browser. */
export function metaAllowed(): boolean {
  return typeof window !== "undefined" && flags !== null && readConsent() === "granted" && !privacySignal() && !internalBrowser() && !qaVisit();
}

/** Whether the consent banner may be shown on this page (flags on, no choice yet, no GPC/DNT, public page). */
export function bannerWanted(pathname: string): boolean {
  return flags !== null && readConsent() === "unset" && !privacySignal() && isBannerPath(pathname);
}

// ---------------------------------------------------------------- Pixel

/** Meta's standard loader, injected only after consent. No advanced matching, no automatic events, no auto PageView. */
export function loadPixel(): void {
  if (window.fbq || !flags?.pixel || !isAllowedPixelId(META_PIXEL_ID)) return;
  const q: Fbq = function (...args: unknown[]) { if (q.callMethod) q.callMethod(...args); else q.queue!.push(args); } as Fbq;
  q.push = q; q.loaded = true; q.version = "2.0"; q.queue = [];
  // Meta's script otherwise sends its own PageView (no event id) on every history.pushState; Pekko sends exactly one
  // PageView per view, with the same id as the server copy (metaPageView), so the automatic one is turned off.
  q.disablePushState = true;
  // ...and the script drops a repeat PageView within one page load unless told otherwise, which would leave later
  // route changes with a server copy only. Each of our PageViews has its own id, so all of them are sent.
  q.allowDuplicatePageViews = true;
  window.fbq = q; if (!window._fbq) window._fbq = q;
  const s = document.createElement("script");
  s.async = true;
  s.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(s);
  q("set", "autoConfig", false, META_PIXEL_ID);
  // Limited Data Use (country 0 / state 0: Meta geolocates and applies it under US state privacy laws). Before init.
  if (flags.ldu !== false) q("dataProcessingOptions", [...LDU.options], LDU.country, LDU.state);
  q("init", META_PIXEL_ID);
}

// ---------------------------------------------------------------- sending

const SENT_KEY = "pk_meta_sent";
function sentIds(): string[] {
  try { const v = JSON.parse(localStorage.getItem(SENT_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}
function wasSent(id: string): boolean { return sentIds().includes(id); }
function markSent(id: string): void {
  try { localStorage.setItem(SENT_KEY, JSON.stringify([...sentIds().filter((x) => x !== id), id].slice(-200))); } catch { /* */ }
}
const inflight = new Set<string>();

export type SendOpts = { auth?: string; fetchImpl?: typeof fetch; /** Ask the server only; the caller fires the Pixel later (CompleteRegistration). */ deferPixel?: boolean };

function firePixel(name: MetaEventName, eventId: string, params: CustomData): void {
  if (flags?.pixel && metaAllowed()) {
    loadPixel();
    window.fbq?.(META_EVENTS[name].standard ? "track" : "trackCustom", name, params, { eventID: eventId });
  }
}

/**
 * Asks the server, then fires the Pixel with the same id. Returns the server's answer (or null when nothing was sent).
 * Non-PageView ids are remembered in this browser so a reload never asks again; the server's once-guard is the real one.
 */
export async function metaSend(name: MetaEventName, eventId: string, custom: CustomData = {}, opts: SendOpts = {}): Promise<{ accepted: boolean; reason?: string } | null> {
  if (!metaAllowed()) return null;
  const once = name !== "PageView";
  if (once && (wasSent(eventId) || inflight.has(eventId))) return null;
  inflight.add(eventId);
  ensureFbCookies(); // so even the first server copy of a visit carries fbp (and fbc from the landing fbclid)
  const params = filterCustom(name, custom);
  try {
    const f = opts.fetchImpl ?? fetch;
    const r = await f("/api/meta/event", {
      method: "POST",
      keepalive: true,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(opts.auth ? { Authorization: `Bearer ${opts.auth}` } : {}) },
      body: JSON.stringify({ event_name: name, event_id: eventId, event_source_url: location.href, custom: params }),
    });
    const j = (await r.json().catch(() => null)) as { accepted?: boolean; reason?: string; event_id?: string } | null;
    if (!j) return null;
    if (j.accepted === true && j.event_id === eventId) {
      if (once) markSent(eventId);
      if (!opts.deferPixel) firePixel(name, eventId, params);
      return { accepted: true };
    }
    if (once && j.reason === "already_fired") markSent(eventId);
    return { accepted: false, reason: j.reason };
  } catch {
    return null;
  } finally {
    inflight.delete(eventId);
  }
}

// ---------------------------------------------------------------- events (called from existing funnel steps)

function uuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** PageView on public pages (marketing EN/ES and /create). One id per view, shared by Pixel and CAPI. */
export function metaPageView(pathname: string): void {
  if (!isMetaPagePath(pathname) || signedInSession()) return;
  void metaSend("PageView", metaEventId.pageView(uuid()));
}

let currentDraft: string | null = null;

function sessionList(key: string): string[] {
  try { const v = JSON.parse(sessionStorage.getItem(key) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
/** 1-based position of this draft among the drafts this tab has started/completed (spec draft_ordinal / menu_ordinal). */
function ordinal(key: string, draftId: string): number {
  const list = sessionList(key);
  if (!list.includes(draftId)) { list.push(draftId); try { sessionStorage.setItem(key, JSON.stringify(list.slice(-50))); } catch { /* */ } }
  return Math.min(50, list.indexOf(draftId) + 1);
}

const ENTRY: Record<string, string> = { cta: "hero_cta", demo: "demo", resume: "resume", direct: "direct" };

/** GuestEditorOpened: the guest editor opened a draft (once per draft, `<draft>:editor_opened`). */
export function metaEditorOpened(draftId: string, source: string, templatePreselected: boolean): void {
  currentDraft = draftId;
  if (signedInSession()) return;
  void metaSend("GuestEditorOpened", metaEventId.editorOpened(draftId), { entry_point: ENTRY[source] ?? "other", template_preselected: templatePreselected });
}

/**
 * MenuCreationStarted (the optimization event): on the editor's draft change (the same place guest_customization_started
 * fires), but only once the board is meaningfully customized vs its template (lib/meta/shared.ts `customization`).
 * Once per draft, id `<draft>:started`.
 */
export function metaDraftChanged(draftId: string, doc: DocLike, template: DocLike, templateId: string): void {
  currentDraft = draftId;
  if (!metaAllowed() || signedInSession() || wasSent(metaEventId.started(draftId))) return;
  const c = customization(doc, template);
  if (!c.meaningful || !c.trigger) return;
  const n = ordinal("pk_meta_started", draftId);
  void metaSend("MenuCreationStarted", metaEventId.started(draftId), {
    trigger: c.trigger, template_id: templateId, draft_ordinal: n, first_for_session: n === 1,
  });
}

/** MenuCreationCompleted (judged, not optimized): meaningful customization, then a finish action. Once per draft. */
export function metaFinishAction(draftId: string, doc: DocLike, template: DocLike, templateId: string, action: FinishAction): void {
  currentDraft = draftId;
  if (!metaAllowed() || signedInSession() || wasSent(metaEventId.completed(draftId))) return;
  const c = customization(doc, template);
  if (!c.meaningful) return;
  const n = ordinal("pk_meta_completed", draftId);
  void metaSend("MenuCreationCompleted", metaEventId.completed(draftId), {
    item_count: c.itemCount, customized_item_count: c.customized, template_id: templateId,
    trigger_action: MENU_COMPLETED.finishActions[action], menu_ordinal: n, first_for_session: n === 1, is_guest: true,
  });
}

/** RegistrationStarted: the guest sign-up form was submitted (registration_started, sign-up mode). Once per draft. */
export function metaRegistrationStarted(): void {
  const d = currentDraft;
  if (!d) return;
  void metaSend("RegistrationStarted", metaEventId.registrationStarted(d), {
    method: "email", from_guest_menu: true, menu_completed: wasSent(metaEventId.completed(d)),
  });
}

/**
 * CompleteRegistration: a new account was created (the same moment HeyCatch's signup_completed fires). The server
 * verifies the access token, that the account is new and not internal, and that the id is `reg:<sha256(user_id)>`.
 *
 * Sign-up usually ends in a full page load (guest sheet → /dashboard/claim), so the Pixel copy cannot be fired on this
 * page reliably. Instead: a one-shot marker (`pk_meta_reg`: the event id and a time, never a token) is written first,
 * the server copy goes out (keepalive), and the Pixel copy is fired by `metaResumeRegistration()` once the server is
 * known to have accepted it, on whichever page is alive next (or here after 4 s if the visitor stays). The Pixel call is
 * guarded by `pk_meta_px` so it happens at most once per id, ever, in this browser.
 */
export function metaCompleteRegistration(userId: string): void {
  const s = signedInSession();
  if (!s?.accessToken || !metaAllowed() || !crypto?.subtle) return;
  void crypto.subtle.digest("SHA-256", new TextEncoder().encode(userId)).then(async (buf) => {
    const hex = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
    const id = metaEventId.registration(hex);
    if (pixelDone(id)) return;
    writeRegMarker({ id, t: Date.now() });
    await metaSend("CompleteRegistration", id, REG_PARAMS, { auth: s.accessToken, deferPixel: true });
    // Not fired right here: this page is usually about to be replaced (the Pixel request would be cancelled).
    setTimeout(() => { void metaResumeRegistration(); }, 4000);
  }).catch(() => undefined);
}

const REG_KEY = "pk_meta_reg";
const PX_KEY = "pk_meta_px";
const REG_TTL_MS = 10 * 60 * 1000;
const REG_PARAMS = { status: true, registration_method: "email" };
type RegMarker = { id: string; t: number; srv?: boolean };
function readRegMarker(): RegMarker | null {
  try {
    const v = JSON.parse(localStorage.getItem(REG_KEY) ?? "null") as RegMarker | null;
    return v && typeof v.id === "string" && ID_REG.test(v.id) && typeof v.t === "number" ? v : null;
  } catch { return null; }
}
function writeRegMarker(m: RegMarker): void { try { localStorage.setItem(REG_KEY, JSON.stringify(m)); } catch { /* */ } }
function clearRegMarker(): void { try { localStorage.removeItem(REG_KEY); } catch { /* */ } }
const ID_REG = /^reg:[0-9a-f]{64}$/;
function pixelDone(id: string): boolean {
  try { const v = JSON.parse(localStorage.getItem(PX_KEY) ?? "[]"); return Array.isArray(v) && v.includes(id); } catch { return false; }
}
function markPixelDone(id: string): void {
  try {
    const v = JSON.parse(localStorage.getItem(PX_KEY) ?? "[]");
    localStorage.setItem(PX_KEY, JSON.stringify([...(Array.isArray(v) ? v : []).filter((x: unknown) => x !== id), id].slice(-20)));
  } catch { /* */ }
}
let resuming = false;

/**
 * Fires the Pixel half of a pending CompleteRegistration, at most once per event id. Safe to call on every page load
 * and route change: it does nothing without a fresh marker, consent and a session. If the server never saw the event
 * (the page unloaded before the answer), it asks again with the same id; "already_fired" means the server accepted it
 * earlier, so only the Pixel copy is missing. Any other refusal (internal account, not new, no consent) drops it.
 */
export async function metaResumeRegistration(): Promise<void> {
  if (resuming) return;
  const m = readRegMarker();
  if (!m) return;
  if (Date.now() - m.t > REG_TTL_MS || pixelDone(m.id)) { clearRegMarker(); return; }
  if (!metaAllowed()) return; // keep it: consent or the flags may arrive on the next page
  resuming = true;
  try {
    let serverDone = m.srv === true || wasSent(m.id);
    if (!serverDone) {
      const s = signedInSession();
      if (!s?.accessToken) return;
      const r = await metaSend("CompleteRegistration", m.id, REG_PARAMS, { auth: s.accessToken, deferPixel: true });
      if (r === null) return; // network trouble or a request already in flight: try again on the next page
      if (!r.accepted && r.reason !== "already_fired") { clearRegMarker(); return; }
      serverDone = true;
    }
    if (!serverDone || pixelDone(m.id) || !metaAllowed()) return;
    markPixelDone(m.id); // before the call: at most once, even if the page unloads right now
    clearRegMarker();
    firePixel("CompleteRegistration", m.id, REG_PARAMS);
  } finally {
    resuming = false;
  }
}
