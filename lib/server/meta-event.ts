/**
 * POST /api/meta/event decision logic (server only), kept pure with injected I/O so it is unit-tested.
 *
 * The browser asks here before it fires any Pixel event. The answer is {accepted:true} only when every rule holds,
 * and only then does the browser call fbq with the same event id (and this server sends the Conversions API copy).
 * Order: flags → pixel guard → same-origin → GPC/DNT → bot → consent → rate limit → event/id/page shape → QA/internal → once.
 */
import {
  CONSENT_COOKIE, META_PIXEL_ID, eventPathAllowed, fbCookieValue, fbclidOf, filterCustom, isAllowedPixelId, isMetaEventName,
  isQaUrl, metaActive, metaEventId, parseConsent, readCookie, stripUrl, validEventId, type MetaEventName, type MetaFlags,
} from "@/lib/meta/shared";
import { buildCapiEvent, sha256, type CapiEvent } from "@/lib/server/meta-capi";

export type MetaReason = "disabled" | "forbidden_pixel" | "cross_site" | "gpc" | "bot" | "no_consent" | "bad_request" | "internal" | "already_fired" | "unauthorized";
export type MetaDecision = { accepted: true; event_id: string; capi: CapiEvent | null } | { accepted: false; reason: MetaReason; event_id?: string };

export type VerifiedUser = { id: string; createdAtMs: number; internal: boolean };

export type DecideDeps = {
  flags: MetaFlags;
  production: boolean;
  /** Hosts this deployment answers on (event_source_url must be one of them). */
  hosts: readonly string[];
  nowMs: number;
  /** Supabase access token → user (null when invalid). Only called for CompleteRegistration. */
  verifyUser: (token: string) => Promise<VerifiedUser | null>;
  /** Atomically claims an event id; false when it was already claimed (once per draft / visitor / user). */
  claimOnce: (eventId: string) => Promise<boolean>;
  /** Per-browser rate limit; checked after the cheap privacy checks, before any account lookup. */
  rateLimit: () => Promise<boolean>;
  pixelId?: string;
};

const BOT = /bot|crawl|spider|slurp|bing|preview|fetch|monitor|lighthouse|headless|phantom|python|curl|wget|httpclient|okhttp|java\/|go-http|axios|node-fetch|uptime|pingdom|scan/i;
const NEW_ACCOUNT_MS = 24 * 60 * 60 * 1000;

export async function decideMetaEvent(req: { headers: Headers; url: string; body: unknown; ip: string | null }, deps: DecideDeps): Promise<MetaDecision> {
  if (!metaActive(deps.flags)) return { accepted: false, reason: "disabled" };
  if (!isAllowedPixelId(deps.pixelId ?? META_PIXEL_ID)) return { accepted: false, reason: "forbidden_pixel" };

  const h = req.headers;
  const site = h.get("sec-fetch-site");
  if (site && site !== "same-origin") return { accepted: false, reason: "cross_site" };
  const origin = h.get("origin");
  try { if (origin && new URL(origin).host !== new URL(req.url).host) return { accepted: false, reason: "cross_site" }; } catch { return { accepted: false, reason: "cross_site" }; }

  if (h.get("sec-gpc") === "1" || h.get("dnt") === "1") return { accepted: false, reason: "gpc" };
  const ua = h.get("user-agent");
  if (!ua || ua.length < 20 || BOT.test(ua)) return { accepted: false, reason: "bot" };

  const cookies = h.get("cookie");
  if (parseConsent(readCookie(cookies, CONSENT_COOKIE)) !== "granted") return { accepted: false, reason: "no_consent" };

  if (!(await deps.rateLimit())) return { accepted: false, reason: "bad_request" };

  const b = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const name = b.event_name;
  if (!isMetaEventName(name)) return { accepted: false, reason: "bad_request" };
  const eventId = b.event_id;
  if (!validEventId(name, eventId)) return { accepted: false, reason: "bad_request" };
  const rawUrl = b.event_source_url;
  const url = stripUrl(rawUrl, deps.hosts);
  if (!url) return { accepted: false, reason: "bad_request" };
  const path = new URL(url).pathname;
  if (!eventPathAllowed(name, path)) return { accepted: false, reason: "bad_request" };
  if (deps.production && isQaUrl(rawUrl)) return { accepted: false, reason: "internal", event_id: eventId };

  let userId: string | null = null;
  if (name === "CompleteRegistration") {
    const auth = h.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const user = token ? await deps.verifyUser(token) : null;
    if (!user || eventId !== metaEventId.registration(sha256(user.id))) return { accepted: false, reason: "unauthorized" };
    if (deps.nowMs - user.createdAtMs > NEW_ACCOUNT_MS) return { accepted: false, reason: "already_fired", event_id: eventId };
    if (user.internal) return { accepted: false, reason: "internal", event_id: eventId };
    userId = user.id;
  }

  // PageView repeats by design (one id per view); every other event is once per draft / visitor / user.
  if (name !== "PageView" && !(await deps.claimOnce(eventId))) return { accepted: false, reason: "already_fired", event_id: eventId };

  const custom = filterCustom(name as MetaEventName, b.custom);
  if (name === "CompleteRegistration") { custom.status = true; custom.registration_method = "email"; }
  const fbp = fbCookieValue(readCookie(cookies, "_fbp"));
  let fbc = fbCookieValue(readCookie(cookies, "_fbc"));
  if (!fbc) { const id = fbclidOf(rawUrl); if (id) fbc = `fb.1.${deps.nowMs}.${id}`; }

  const capi = deps.flags.capi
    ? buildCapiEvent({ name, eventId, url, nowMs: deps.nowMs, ip: req.ip, ua, fbp, fbc, userId, custom })
    : null;
  return { accepted: true, event_id: eventId, capi };
}
