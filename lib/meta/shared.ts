/**
 * Meta (Pixel + Conversions API) for pekkotv.com: the rules shared by the browser and the server.
 * Client-safe: no server imports, no React. See docs/META_TRACKING.md.
 *
 * Meta delivery sits on top of the existing analytics (docs/ANALYTICS_EVENTS.md). It never adds a second funnel:
 * each Meta event is fired from an existing funnel step and is sent only when ALL of these hold:
 *  - META_PIXEL_ENABLED / META_CAPI_ENABLED is exactly "true" (both default off: no banner, no script, no request);
 *  - the visitor clicked "Allow" for marketing cookies (opt-in);
 *  - the browser does not send Global Privacy Control or Do Not Track;
 *  - the browser/account is not internal or test traffic, and the page is a public page.
 *
 * Only the Pekko TV Pixel is ever used (META_PIXEL_ID below). Any other id disables Meta entirely.
 */

/** Pekko TV Pixel / dataset (ad account act_1026246707169650). The ONLY pixel this site may load or send to. */
export const META_PIXEL_ID = "3361990140675171";

/** Allowlist guard: true only for the Pekko pixel. Anything else (another business's pixel, a typo) disables Meta. */
export function isAllowedPixelId(id: unknown): boolean {
  return id === META_PIXEL_ID;
}

/** A flag is on only when it is "true" or "on" (case-insensitive, trimmed). Unset, "1", "yes", "off" etc. stay off. */
export function flagOn(v: string | undefined | null): boolean {
  const s = (v ?? "").trim().toLowerCase();
  return s === "true" || s === "on";
}

/** `ldu`: Meta Limited Data Use (US state privacy laws), on unless META_LDU is "off"/"false". */
export type MetaFlags = { pixel: boolean; capi: boolean; ldu?: boolean };

export function metaFlags(env: Record<string, string | undefined> = process.env): MetaFlags {
  return { pixel: flagOn(env.META_PIXEL_ENABLED), capi: flagOn(env.META_CAPI_ENABLED), ldu: lduOn(env) };
}

/** Limited Data Use is on by default; only an explicit "off"/"false" turns it off. */
export function lduOn(env: Record<string, string | undefined> = process.env): boolean {
  const s = (env.META_LDU ?? "").trim().toLowerCase();
  return !(s === "off" || s === "false");
}

/**
 * Meta Limited Data Use with country 0 / state 0: Meta geolocates each event and applies LDU where a US state
 * privacy law requires it (e.g. California, Colorado, Connecticut, …). Same values for the Pixel and the CAPI.
 */
export const LDU = { options: ["LDU"] as const, country: 0, state: 0 };

/** Production deployments never send a Meta test event code. */
export function isProductionEnv(env: Record<string, string | undefined> = process.env): boolean {
  return env.VERCEL_ENV === "production";
}

/** Whether anything Meta-related (banner, link, script, endpoint) is active at all. */
export function metaActive(f: MetaFlags): boolean {
  return (f.pixel || f.capi) && isAllowedPixelId(META_PIXEL_ID);
}

// ---------------------------------------------------------------- consent cookie

/** First-party consent cookie: "g.<unix s>" after Allow, "d.<unix s>" after Decline. Nothing else is stored in it. */
export const CONSENT_COOKIE = "pk_mkt";
/** 13 months, then the visitor is asked again. */
export const CONSENT_MAX_AGE_S = 395 * 24 * 60 * 60;

export type ConsentState = "granted" | "denied" | "unset";

export function parseConsent(value: string | null | undefined): ConsentState {
  if (!value) return "unset";
  if (/^g\.\d{9,11}$/.test(value)) return "granted";
  if (/^d\.\d{9,11}$/.test(value)) return "denied";
  return "unset";
}

export function consentValue(state: "granted" | "denied", nowMs = Date.now()): string {
  return `${state === "granted" ? "g" : "d"}.${Math.floor(nowMs / 1000)}`;
}

/** Reads one cookie from a Cookie header (or document.cookie). */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

// ---------------------------------------------------------------- pages

/** Public pages where Meta may run (PageView + banner). Never dashboards, developer/staff tools, TV, player, pairing or API. */
const MARKETING = ["/", "/features", "/pricing", "/faq", "/support", "/contact"];
const PAGE_PATHS = new Set<string>([
  ...MARKETING, ...MARKETING.map((p) => (p === "/" ? "/es" : `/es${p}`)),
  "/create", "/es/create",
]);
/** Pages that show the consent banner (and its "Privacy choices" link) but send no PageView. */
const BANNER_ONLY = new Set<string>(["/login", "/signup", "/privacy", "/terms", "/account-deletion"]);
/** Pages a CompleteRegistration may come from (sign-up returns here with a session). */
const REGISTRATION_PATHS = new Set<string>(["/create", "/es/create", "/login", "/signup", "/auth/confirm", "/dashboard/claim"]);
/** Never anything here, even with consent. */
const SILENT = /^\/(api|tv|player|pair|dashboard|developer|dev|preview|layout-studio|admin|staff)(\/|$)/;

export function normPath(p: string): string {
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}
export function isMetaPagePath(path: string): boolean {
  return PAGE_PATHS.has(normPath(path));
}
export function isBannerPath(path: string): boolean {
  const p = normPath(path);
  return PAGE_PATHS.has(p) || BANNER_ONLY.has(p);
}

// ---------------------------------------------------------------- events

/** Spec events (pekko-tracking-spec_v2 §6) this site sends. Standard events use fbq("track"), the rest "trackCustom". */
export const META_EVENTS = {
  PageView: { standard: true },
  GuestEditorOpened: { standard: false },
  MenuCreationStarted: { standard: false },
  MenuCreationCompleted: { standard: false },
  RegistrationStarted: { standard: false },
  CompleteRegistration: { standard: true },
} as const;
export type MetaEventName = keyof typeof META_EVENTS;

export function isMetaEventName(v: unknown): v is MetaEventName {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(META_EVENTS, v);
}

const UUID = "[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}";
const HEX32 = "[0-9a-f]{32}";
const DRAFT = `(?:${UUID}|${HEX32})`;

/**
 * Stable event ids (spec §5). The same string is the browser `eventID` and the server `event_id`, so Meta counts
 * each event once. Per-draft ids use the guest draft id (a random UUID made by the editor, lib/guest-draft.ts).
 */
export const metaEventId = {
  pageView: (pageViewId: string) => `pv:${pageViewId}`,
  editorOpened: (draftId: string) => `${draftId}:editor_opened`,
  started: (draftId: string) => `${draftId}:started`,
  completed: (draftId: string) => `${draftId}:completed`,
  registrationStarted: (draftId: string) => `regstart:${draftId}`,
  /** `reg:<SHA-256 hex of the Supabase user id>`: deterministic like the spec's reg:<user_id>, without the raw id. */
  registration: (userIdSha256: string) => `reg:${userIdSha256}`,
};

const ID_SHAPE: Record<MetaEventName, RegExp> = {
  PageView: new RegExp(`^pv:${UUID}$`, "i"),
  GuestEditorOpened: new RegExp(`^${DRAFT}:editor_opened$`, "i"),
  MenuCreationStarted: new RegExp(`^${DRAFT}:started$`, "i"),
  MenuCreationCompleted: new RegExp(`^${DRAFT}:completed$`, "i"),
  RegistrationStarted: new RegExp(`^regstart:${DRAFT}$`, "i"),
  CompleteRegistration: /^reg:[0-9a-f]{64}$/,
};

export function validEventId(name: MetaEventName, id: unknown): id is string {
  return typeof id === "string" && id.length <= 120 && ID_SHAPE[name].test(id);
}

/** Pages each event may come from. */
export function eventPathAllowed(name: MetaEventName, path: string): boolean {
  const p = normPath(path);
  if (SILENT.test(p) && !(name === "CompleteRegistration" && REGISTRATION_PATHS.has(p))) return false;
  if (name === "PageView") return PAGE_PATHS.has(p);
  if (name === "CompleteRegistration") return REGISTRATION_PATHS.has(p);
  return p === "/create" || p === "/es/create";
}

// ---------------------------------------------------------------- custom_data allowlist

type Rule = { type: "string"; values?: readonly string[]; pattern?: RegExp } | { type: "number"; min: number; max: number } | { type: "boolean" };
const TEMPLATE_ID: Rule = { type: "string", pattern: /^[a-z0-9-]{1,40}$/ };

/** Every parameter that may reach Meta, per event (spec §6). Anything else is dropped. No menu text, names, prices, emails. */
export const CUSTOM_ALLOWLIST: Record<MetaEventName, Record<string, Rule>> = {
  PageView: {},
  GuestEditorOpened: {
    entry_point: { type: "string", values: ["hero_cta", "nav", "pricing", "direct", "demo", "resume", "other"] },
    template_preselected: { type: "boolean" },
  },
  MenuCreationStarted: {
    trigger: { type: "string", values: ["item_changed", "item_added", "text_changed", "photo_added"] },
    template_id: TEMPLATE_ID,
    draft_ordinal: { type: "number", min: 1, max: 50 },
    first_for_session: { type: "boolean" },
  },
  MenuCreationCompleted: {
    item_count: { type: "number", min: 0, max: 500 },
    customized_item_count: { type: "number", min: 0, max: 500 },
    template_id: TEMPLATE_ID,
    trigger_action: { type: "string", values: ["save", "preview_full_screen", "continue_create_account"] },
    menu_ordinal: { type: "number", min: 1, max: 50 },
    first_for_session: { type: "boolean" },
    is_guest: { type: "boolean" },
  },
  RegistrationStarted: {
    method: { type: "string", values: ["email"] },
    from_guest_menu: { type: "boolean" },
    menu_completed: { type: "boolean" },
  },
  CompleteRegistration: {
    status: { type: "boolean" },
    registration_method: { type: "string", values: ["email"] },
  },
};

export type CustomData = Record<string, string | number | boolean>;

/** Keeps only allowlisted, well-typed parameters for this event. */
export function filterCustom(name: MetaEventName, raw: unknown): CustomData {
  const out: CustomData = {};
  if (!raw || typeof raw !== "object") return out;
  const rules = CUSTOM_ALLOWLIST[name];
  for (const [k, rule] of Object.entries(rules)) {
    const v = (raw as Record<string, unknown>)[k];
    if (rule.type === "boolean" && typeof v === "boolean") out[k] = v;
    else if (rule.type === "number" && typeof v === "number" && Number.isInteger(v) && v >= rule.min && v <= rule.max) out[k] = v;
    else if (rule.type === "string" && typeof v === "string") {
      if (rule.values && !rule.values.includes(v)) continue;
      if (rule.pattern && !rule.pattern.test(v)) continue;
      out[k] = v;
    }
  }
  return out;
}

// ---------------------------------------------------------------- URLs and QA traffic

/** The page URL Meta's Conversions API receives: origin + path only (no query, no fragment). "" when not this site. */
export function stripUrl(raw: unknown, allowedHosts: readonly string[]): string {
  if (typeof raw !== "string" || raw.length > 2000) return "";
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (!allowedHosts.includes(u.host)) return "";
    return `${u.origin}${u.pathname}`;
  } catch {
    return "";
  }
}

/** QA campaigns (utm_campaign starting "pekko-qa-") are internal traffic in Production (spec §8). */
export const QA_CAMPAIGN = /^pekko-qa-/i;

export function isQaUrl(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  try { return QA_CAMPAIGN.test(new URL(raw).searchParams.get("utm_campaign") ?? ""); } catch { return false; }
}

/** fbclid from a URL, unchanged (Meta: case-sensitive, never altered). */
export function fbclidOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const v = new URL(raw).searchParams.get("fbclid");
    return v && /^[A-Za-z0-9_-]{1,500}$/.test(v) ? v : null;
  } catch { return null; }
}

/** Cookie-shaped fbp/fbc (fb.<n>.<ms>.<value>) or null; never altered. */
export function fbCookieValue(v: string | null | undefined): string | null {
  return v && /^fb\.\d\.\d{10,14}\.[A-Za-z0-9_.-]{1,500}$/.test(v) ? v : null;
}

// ---------------------------------------------------------------- meaningful customization (MenuCreationStarted / Completed)

export type ItemLike = { name?: unknown; price?: unknown; imageMediaId?: unknown };
export type DocLike = {
  title?: unknown; subtitle?: unknown; footer?: unknown; featureTitle?: unknown; featureDetail?: unknown;
  imageMediaId?: unknown; logoMediaId?: unknown;
  sections?: { name?: unknown; items?: ItemLike[] }[] | null;
};

const norm = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").toLowerCase() : "");
/** Text fields of a board a visitor writes: headline, subtitle, footer, promo band. (Not the draft's own name.) */
const TEXT_FIELDS = ["title", "subtitle", "footer", "featureTitle", "featureDetail"] as const;
/** Photos the visitor uploaded in the guest editor (lib/guest-draft.ts ids); bundled stock photos never count. */
const isUpload = (v: unknown) => typeof v === "string" && v.startsWith("guest:");

export type Customization = {
  itemCount: number;
  /** Items whose (name, price) differ from the template's, with both filled. */
  customized: number;
  added: boolean;
  changed: boolean;
  /** A headline / subtitle / footer / promo / section text set to something new (not cleared). */
  textChanged: boolean;
  /** The visitor uploaded a photo or logo. */
  photoAdded: boolean;
  /** Meaningful customization: any of the above. Untouched templates, colour/font/layout-only changes never count. */
  meaningful: boolean;
  trigger: "item_changed" | "item_added" | "text_changed" | "photo_added" | null;
};

/**
 * Whether the visitor really customized the board, compared with the template it started from (spec §6, as amended
 * by Francisco on Nov 28: simple menus and promotional boards qualify). Meaningful = at least one of:
 *  - an item with a name AND a price whose (name, price) pair is not one of the template's (edited or added item);
 *  - a headline, subtitle, footer, promo or section heading changed to new, non-empty text;
 *  - an uploaded photo or logo.
 * Never: the untouched template, reloads, colour/font/layout/stock-photo changes, clearing text, or the draft name.
 */
export function customization(doc: DocLike, template: DocLike | ItemLike[]): Customization {
  const tpl: DocLike = Array.isArray(template) ? { sections: [{ items: template }] } : template;
  const tplItems = (tpl.sections ?? []).flatMap((s) => s.items ?? []);
  const defaults = new Set(tplItems.map((i) => `${norm(i.name)}\u0000${norm(i.price)}`));
  const defaultNames = new Set(tplItems.map((i) => norm(i.name)));
  let itemCount = 0, customized = 0, added = false, changed = false, photoAdded = false;
  for (const s of doc.sections ?? []) for (const i of s.items ?? []) {
    if (isUpload(i.imageMediaId)) photoAdded = true;
    const name = norm(i.name), price = norm(i.price);
    if (!name && !price) continue;
    itemCount++;
    if (!name || !price) continue;
    if (defaults.has(`${name}\u0000${price}`)) continue;
    customized++;
    if (defaultNames.has(name)) changed = true; else added = true;
  }
  if (isUpload(doc.imageMediaId) || isUpload(doc.logoMediaId)) photoAdded = true;
  const tplTexts = new Set<string>([...TEXT_FIELDS.map((k) => norm(tpl[k])), ...(tpl.sections ?? []).map((s) => norm(s.name))].filter(Boolean));
  const texts = [...TEXT_FIELDS.map((k) => norm(doc[k])), ...(doc.sections ?? []).map((s) => norm(s.name))];
  const textChanged = texts.some((t) => t && !tplTexts.has(t));
  const trigger = changed ? "item_changed" : added ? "item_added" : textChanged ? "text_changed" : photoAdded ? "photo_added" : null;
  return { itemCount, customized, added, changed, textChanged, photoAdded, meaningful: trigger !== null, trigger };
}

/**
 * MenuCreationCompleted (Francisco, Nov 28): meaningful customization (above) followed by an explicit finish action.
 * No minimum item count. Once per draft (`<draft>:completed`).
 */
export const MENU_COMPLETED = {
  /** guest editor action → spec trigger_action */
  finishActions: {
    save: "save",
    preview: "preview_full_screen",
    // "Show on my TV", "Share" and "Download" all open the create-account sheet in the shipped flow.
    display: "continue_create_account",
    share: "continue_create_account",
    download: "continue_create_account",
  } as const,
};
export type FinishAction = keyof typeof MENU_COMPLETED.finishActions;
