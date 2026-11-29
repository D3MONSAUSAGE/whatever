/**
 * Meta Conversions API sender (server only). See docs/META_TRACKING.md for exactly what is sent.
 *
 * - Token: META_CAPI_ACCESS_TOKEN (server env only). It is put in the request URL as Meta documents, and that URL is
 *   never logged. Optional META_TEST_EVENT_CODE (Events Manager → Test events) is ignored on Production deployments.
 * - user_data is minimal: client_ip_address + client_user_agent from the consenting request, the _fbp/_fbc cookies
 *   when present, and external_id = SHA-256 of the Supabase user id (CompleteRegistration only). No email, phone,
 *   name or any menu/business content. custom_data is allowlist-only (lib/meta/shared.ts).
 * - The event (including event_time) is built once, so a retry is byte-identical and Meta deduplicates it.
 */
import { createHash } from "node:crypto";
import { LDU, META_PIXEL_ID, isAllowedPixelId, isProductionEnv, lduOn, type CustomData, type MetaEventName } from "@/lib/meta/shared";

export const DEFAULT_GRAPH_VERSION = "v27.0";

export function sha256(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

export type CapiUserData = {
  client_ip_address?: string;
  client_user_agent?: string;
  fbp?: string;
  fbc?: string;
  external_id?: string[];
};

export type CapiEvent = {
  event_name: MetaEventName;
  event_time: number;
  event_id: string;
  action_source: "website";
  event_source_url: string;
  user_data: CapiUserData;
  custom_data?: CustomData;
  /** Limited Data Use (see LDU in lib/meta/shared.ts). */
  data_processing_options?: string[];
  data_processing_options_country?: number;
  data_processing_options_state?: number;
};

export function buildCapiEvent(input: {
  name: MetaEventName;
  eventId: string;
  url: string;
  nowMs: number;
  ip: string | null;
  ua: string | null;
  fbp: string | null;
  fbc: string | null;
  userId?: string | null;
  custom: CustomData;
}): CapiEvent {
  const user_data: CapiUserData = {};
  if (input.ip && input.ip !== "unknown") user_data.client_ip_address = input.ip;
  if (input.ua) user_data.client_user_agent = input.ua.slice(0, 512);
  if (input.fbp) user_data.fbp = input.fbp;
  if (input.fbc) user_data.fbc = input.fbc;
  if (input.userId) user_data.external_id = [sha256(input.userId)];
  const ev: CapiEvent = {
    event_name: input.name,
    event_time: Math.floor(input.nowMs / 1000),
    event_id: input.eventId,
    action_source: "website",
    event_source_url: input.url,
    user_data,
  };
  if (Object.keys(input.custom).length) ev.custom_data = input.custom;
  return ev;
}

export type CapiEnv = Record<string, string | undefined>;

export function capiToken(env: CapiEnv = process.env): string | null {
  const t = (env.META_CAPI_ACCESS_TOKEN ?? "").trim();
  return t ? t : null;
}

/** The test event code, only when set and never on a Production deployment. */
export function testEventCode(env: CapiEnv = process.env): string | null {
  if (isProductionEnv(env)) return null;
  const code = (env.META_TEST_EVENT_CODE ?? "").trim();
  return code ? code : null;
}

export function capiBody(ev: CapiEvent, env: CapiEnv = process.env): { data: CapiEvent[]; test_event_code?: string } {
  const event: CapiEvent = lduOn(env)
    ? { ...ev, data_processing_options: [...LDU.options], data_processing_options_country: LDU.country, data_processing_options_state: LDU.state }
    : { ...ev, data_processing_options: [] };
  const code = testEventCode(env);
  return code ? { data: [event], test_event_code: code } : { data: [event] };
}

export function capiEndpoint(env: CapiEnv = process.env): string {
  const v = (env.META_GRAPH_VERSION ?? "").trim();
  const version = /^v\d{1,3}\.\d$/.test(v) ? v : DEFAULT_GRAPH_VERSION;
  return `https://graph.facebook.com/${version}/${META_PIXEL_ID}/events`;
}

export type SendResult = { ok: boolean; status: number | "skipped" | "network"; fbtraceId?: string };

/**
 * Sends one event. Retries 5xx/429/network errors twice (0.5 s, 2 s) with the identical body; 4xx is not retried.
 * Logs only the event name, event id, LDU values, test-code, fbp and fbc presence (1/0, never the values), status and Meta's fbtrace_id: never the URL (token), the body or any user data.
 */
export async function sendCapi(ev: CapiEvent, opts: { env?: CapiEnv; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): Promise<SendResult> {
  const env = opts.env ?? process.env;
  const token = capiToken(env);
  if (!token || !isAllowedPixelId(META_PIXEL_ID)) return { ok: false, status: "skipped" };
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const url = `${capiEndpoint(env)}?access_token=${encodeURIComponent(token)}`;
  const payload = capiBody(ev, env);
  const body = JSON.stringify(payload);
  const sent = payload.data[0];
  // Non-secret facts about the payload, for log verification: event id, LDU values, whether a test code rode along.
  const facts = ` id=${ev.event_id} dpo=${(sent.data_processing_options ?? []).join(",") || "none"}/${sent.data_processing_options_country ?? "-"}/${sent.data_processing_options_state ?? "-"} test=${payload.test_event_code ? 1 : 0} fbp=${sent.user_data.fbp ? 1 : 0} fbc=${sent.user_data.fbc ? 1 : 0}`;
  const waits = [500, 2000];
  for (let attempt = 0; ; attempt++) {
    let status: number | "network" = "network";
    let fbtraceId: string | undefined;
    let received: number | undefined;
    try {
      const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(5000) });
      status = r.status;
      try {
        const j = (await r.json()) as { fbtrace_id?: unknown; events_received?: unknown };
        if (typeof j?.fbtrace_id === "string") fbtraceId = j.fbtrace_id.slice(0, 64);
        if (typeof j?.events_received === "number") received = j.events_received; // a count, nothing else from the body
      } catch { /* no body */ }
      if (r.ok) {
        console.info(`meta capi sent event=${ev.event_name}${facts} status=${status}${received !== undefined ? ` received=${received}` : ""}${fbtraceId ? ` fbtrace=${fbtraceId}` : ""}`);
        return { ok: true, status, fbtraceId };
      }
    } catch { /* network error or timeout */ }
    const retry = status === "network" || status === 429 || (typeof status === "number" && status >= 500);
    if (!retry || attempt >= waits.length) {
      console.warn(`meta capi failed event=${ev.event_name}${facts} status=${status}${fbtraceId ? ` fbtrace=${fbtraceId}` : ""}`);
      return { ok: false, status, fbtraceId };
    }
    await sleep(waits[attempt]);
  }
}

/**
 * Preview-only escape hatch for testing CompleteRegistration with a team test inbox. Never on Production. Two modes:
 *  - "1"/"true"/"on": also needs META_TEST_EVENT_CODE (every server event lands in Test events only);
 *  - "live": no test code needed, so one clearly marked test registration reaches the live dataset (used once, with
 *    Marketing's knowledge, to prove browser/server deduplication in Overview).
 * Either way it only lets through internal-domain addresses whose local part contains "+metatest"; developer
 * accounts, comp accounts and analytics exclusions stay excluded.
 */
export function internalTestAllowed(email: string | null | undefined, env: CapiEnv = process.env): boolean {
  if (isProductionEnv(env)) return false;
  const flag = (env.META_ALLOW_INTERNAL_TEST ?? "").trim().toLowerCase();
  const local = (email ?? "").split("@")[0]?.toLowerCase() ?? "";
  if (!local.includes("+metatest")) return false;
  if (flag === "live") return true;
  return (flag === "1" || flag === "true" || flag === "on") && !!testEventCode(env);
}
