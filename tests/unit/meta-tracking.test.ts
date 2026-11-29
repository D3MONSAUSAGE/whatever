import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONSENT_COOKIE, CUSTOM_ALLOWLIST, META_PIXEL_ID, MENU_COMPLETED, customization, eventPathAllowed, filterCustom, flagOn, isAllowedPixelId,
  metaActive, metaEventId, metaFlags, stripUrl, validEventId,
} from "@/lib/meta/shared";
import { decideMetaEvent, type DecideDeps } from "@/lib/server/meta-event";
import { buildCapiEvent, capiBody, internalTestAllowed, sendCapi, sha256 } from "@/lib/server/meta-capi";

const DRAFT = "3f1c2b4a-9d8e-4f7a-8b6c-5d4e3f2a1b0c";
const USER = "5b1f0c2e-1111-4222-8333-944455556666";
const PV = "0e9d8c7b-6a5f-4e3d-8c2b-1a0f9e8d7c6b";
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram";
const GRANTED = `${CONSENT_COOKIE}=g.1795900000`;

function headers(extra: Record<string, string> = {}): Headers {
  return new Headers({ "user-agent": UA, "sec-fetch-site": "same-origin", origin: "https://pekkotv.com", cookie: GRANTED, ...extra });
}
function deps(over: Partial<DecideDeps> = {}): DecideDeps {
  const claimed = new Set<string>();
  return {
    flags: { pixel: true, capi: true }, production: true, hosts: ["pekkotv.com"], nowMs: 1_795_900_000_000,
    verifyUser: async () => ({ id: USER, createdAtMs: 1_795_899_000_000, internal: false }),
    claimOnce: async (id) => { if (claimed.has(id)) return false; claimed.add(id); return true; },
    rateLimit: async () => true,
    ...over,
  };
}
const started = (custom: Record<string, unknown> = { trigger: "item_changed", template_id: "ember-oak", draft_ordinal: 1, first_for_session: true }, url = "https://pekkotv.com/create?utm_source=meta&fbclid=AbC_123") =>
  ({ event_name: "MenuCreationStarted", event_id: metaEventId.started(DRAFT), event_source_url: url, custom });
const req = (body: unknown, h = headers()) => ({ headers: h, url: "https://pekkotv.com/api/meta/event", body, ip: "203.0.113.9" });

describe("flags and pixel guard", () => {
  it("is off unless a flag is 'true' or 'on'", () => {
    for (const v of [undefined, "", "1", "yes", "false", "off"]) expect(flagOn(v), String(v)).toBe(false);
    for (const v of ["true", "TRUE ", "on", " On"]) expect(flagOn(v), v).toBe(true);
    expect(metaFlags({})).toEqual({ pixel: false, capi: false, ldu: true });
    expect(metaFlags({ META_PIXEL_ENABLED: "on", META_CAPI_ENABLED: "on", META_LDU: "off" })).toEqual({ pixel: true, capi: true, ldu: false });
    expect(metaActive(metaFlags({}))).toBe(false);
    expect(metaActive(metaFlags({ META_CAPI_ENABLED: "true" }))).toBe(true);
  });
  it("accepts only the Pekko TV pixel", () => {
    expect(META_PIXEL_ID).toBe("3361990140675171");
    expect(isAllowedPixelId("3361990140675171")).toBe(true);
    expect(isAllowedPixelId("1234567890123456")).toBe(false);
    expect(isAllowedPixelId(undefined)).toBe(false);
  });
  it("never contains another business's pixel id anywhere in the repository (checked by hash, so the id itself is not in the repo)", () => {
    const FORBIDDEN_SHA = "ae974b54871399fe1fb1178d3afbfa575615c9f5170af41541d93983d333f843";
    const files = execSync("git ls-files", { encoding: "utf8" }).split("\n").filter((f) => f && !/\.(png|jpe?g|gif|webp|mp4|ico|woff2?|ttf|otf|pdf|zip|apk)$/i.test(f));
    const hits: string[] = [];
    for (const f of files) {
      let text = "";
      try { text = readFileSync(f, "utf8"); } catch { continue; }
      for (const m of text.matchAll(/\d{15,16}/g)) if (createHash("sha256").update(m[0]).digest("hex") === FORBIDDEN_SHA) hits.push(f);
    }
    expect(hits).toEqual([]);
  });
});

describe("POST /api/meta/event with both flags off", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("does not exist (404) and touches nothing", async () => {
    vi.stubEnv("META_PIXEL_ENABLED", "");
    vi.stubEnv("META_CAPI_ENABLED", "");
    const { POST } = await import("@/app/api/meta/event/route");
    const r = await POST(new Request("https://pekkotv.com/api/meta/event", { method: "POST", body: JSON.stringify(started()), headers: headers() }));
    expect(r.status).toBe(404);
  });
});

describe("server decision: consent, GPC/DNT, exclusions", () => {
  it("refuses when Meta is disabled", async () => {
    expect(await decideMetaEvent(req(started()), deps({ flags: { pixel: false, capi: false } }))).toEqual({ accepted: false, reason: "disabled" });
  });
  it("refuses without an explicit Allow (no cookie, declined, malformed)", async () => {
    for (const cookie of ["", `${CONSENT_COOKIE}=d.1795900000`, `${CONSENT_COOKIE}=yes`, "_fbp=fb.1.1795890000000.123"]) {
      expect((await decideMetaEvent(req(started(), headers({ cookie })), deps())), cookie).toMatchObject({ accepted: false, reason: "no_consent" });
    }
  });
  it("Global Privacy Control or Do Not Track means nothing, even with consent", async () => {
    expect(await decideMetaEvent(req(started(), headers({ "sec-gpc": "1" })), deps())).toMatchObject({ accepted: false, reason: "gpc" });
    expect(await decideMetaEvent(req(started(), headers({ dnt: "1" })), deps())).toMatchObject({ accepted: false, reason: "gpc" });
  });
  it("refuses cross-site requests and bots", async () => {
    expect(await decideMetaEvent(req(started(), headers({ "sec-fetch-site": "cross-site" })), deps())).toMatchObject({ reason: "cross_site" });
    expect(await decideMetaEvent(req(started(), headers({ origin: "https://evil.example" })), deps())).toMatchObject({ reason: "cross_site" });
    expect(await decideMetaEvent(req(started(), headers({ "user-agent": "curl/8.0" })), deps())).toMatchObject({ reason: "bot" });
  });
  it("excludes QA campaigns in Production (not in preview, where QA uses a test code)", async () => {
    const qa = started(undefined, "https://pekkotv.com/create?utm_campaign=pekko-qa-001&fbclid=TESTFBCLID123");
    expect(await decideMetaEvent(req(qa), deps())).toMatchObject({ accepted: false, reason: "internal" });
    expect(await decideMetaEvent(req(qa), deps({ production: false }))).toMatchObject({ accepted: true });
  });
  it("never runs on dashboards, developer tools, TV, player, pairing or API pages, or other hosts", async () => {
    for (const p of ["/dashboard", "/dashboard/menus", "/developer/analytics", "/tv", "/player", "/pair", "/api/x", "/dev", "/layout-studio"]) {
      expect(eventPathAllowed("PageView", p), p).toBe(false);
      expect(eventPathAllowed("MenuCreationStarted", p), p).toBe(false);
    }
    expect(await decideMetaEvent(req(started(undefined, "https://pekkotv.com/dashboard")), deps())).toMatchObject({ reason: "bad_request" });
    expect(await decideMetaEvent(req(started(undefined, "https://other.example/create")), deps())).toMatchObject({ reason: "bad_request" });
    for (const p of ["/", "/es", "/pricing", "/es/pricing", "/create", "/es/create"]) expect(eventPathAllowed("PageView", p), p).toBe(true);
  });
  it("CompleteRegistration: verified new, non-internal account only, id reg:<user_id>", async () => {
    const body = { event_name: "CompleteRegistration", event_id: metaEventId.registration(sha256(USER)), event_source_url: "https://pekkotv.com/create", custom: {} };
    expect(await decideMetaEvent(req(body), deps())).toMatchObject({ accepted: false, reason: "unauthorized" });
    const authed = headers({ authorization: "Bearer tok" });
    expect(await decideMetaEvent(req({ ...body, event_id: metaEventId.registration(sha256(DRAFT)) }, authed), deps())).toMatchObject({ reason: "unauthorized" });
    expect(await decideMetaEvent(req(body, authed), deps({ verifyUser: async () => ({ id: USER, createdAtMs: 1_795_899_000_000, internal: true }) }))).toMatchObject({ reason: "internal" });
    expect(await decideMetaEvent(req(body, authed), deps({ verifyUser: async () => ({ id: USER, createdAtMs: 1_700_000_000_000, internal: false }) }))).toMatchObject({ reason: "already_fired" });
    const ok = await decideMetaEvent(req(body, authed), deps());
    expect(ok).toMatchObject({ accepted: true, event_id: `reg:${sha256(USER)}` });
    if (!ok.accepted) throw new Error();
    expect(ok.capi!.user_data.external_id).toEqual([sha256(USER)]);
    expect(ok.capi!.custom_data).toEqual({ status: true, registration_method: "email" });
    expect(JSON.stringify(ok.capi)).not.toContain(USER);
  });
});

describe("dedup ids and once-guards", () => {
  it("uses the spec's stable ids, the same string for browser and server", () => {
    expect(metaEventId.started(DRAFT)).toBe(`${DRAFT}:started`);
    expect(metaEventId.completed(DRAFT)).toBe(`${DRAFT}:completed`);
    expect(metaEventId.editorOpened(DRAFT)).toBe(`${DRAFT}:editor_opened`);
    expect(metaEventId.registrationStarted(DRAFT)).toBe(`regstart:${DRAFT}`);
    expect(metaEventId.registration(sha256(USER))).toBe(`reg:${sha256(USER)}`);
    expect(validEventId("CompleteRegistration", `reg:${USER}`)).toBe(false); // the raw user id never goes to Meta
    expect(validEventId("MenuCreationStarted", `${DRAFT}:started`)).toBe(true);
    expect(validEventId("MenuCreationStarted", `x.${Date.now()}`)).toBe(false);
    expect(validEventId("MenuCreationStarted", `${DRAFT}:completed`)).toBe(false);
    expect(validEventId("PageView", `pv:${PV}`)).toBe(true);
  });
  it("MenuCreationStarted is accepted once per draft; the server copy carries the browser's id", async () => {
    const d = deps();
    const first = await decideMetaEvent(req(started()), d);
    expect(first).toMatchObject({ accepted: true, event_id: `${DRAFT}:started` });
    if (!first.accepted) throw new Error();
    expect(first.capi!.event_id).toBe(`${DRAFT}:started`);
    expect(first.capi!.event_name).toBe("MenuCreationStarted");
    expect(await decideMetaEvent(req(started()), d)).toMatchObject({ accepted: false, reason: "already_fired" });
  });
  it("PageView repeats (one id per view) and pixel-only mode sends no CAPI copy", async () => {
    const pv = { event_name: "PageView", event_id: `pv:${PV}`, event_source_url: "https://pekkotv.com/es/pricing", custom: {} };
    const d = deps({ flags: { pixel: true, capi: false } });
    const a = await decideMetaEvent(req(pv), d);
    const b = await decideMetaEvent(req(pv), d);
    expect(a).toEqual({ accepted: true, event_id: `pv:${PV}`, capi: null });
    expect(b).toEqual(a);
  });
});

describe("what reaches Meta", () => {
  it("only allowlisted parameters; no menu text, names, prices or emails", () => {
    const out = filterCustom("MenuCreationCompleted", {
      item_count: 9, customized_item_count: 4, template_id: "ember-oak", trigger_action: "save", menu_ordinal: 1, first_for_session: true, is_guest: true,
      menu_name: "Tacos Lupita", items: ["Burrata $16"], email: "a@b.com", price: "$12", template_id_bad: "x",
    });
    expect(out).toEqual({ item_count: 9, customized_item_count: 4, template_id: "ember-oak", trigger_action: "save", menu_ordinal: 1, first_for_session: true, is_guest: true });
    expect(filterCustom("MenuCreationStarted", { template_id: "Tacos Lupita!" })).toEqual({});
    expect(filterCustom("PageView", { anything: 1 })).toEqual({});
    for (const rules of Object.values(CUSTOM_ALLOWLIST)) for (const k of Object.keys(rules)) expect(k).not.toMatch(/email|name|phone|price|menu_text|title/);
  });
  it("CAPI event: URL without query, IP/UA from the request, fbp/fbc, nothing else in user_data", async () => {
    const r = await decideMetaEvent(req(started(), headers({ cookie: `${GRANTED}; _fbp=fb.1.1795890000000.987654321` })), deps());
    if (!r.accepted) throw new Error(r.reason);
    const ev = r.capi!;
    expect(ev.event_source_url).toBe("https://pekkotv.com/create");
    expect(ev.action_source).toBe("website");
    expect(ev.event_time).toBe(1_795_900_000);
    expect(Object.keys(ev.user_data).sort()).toEqual(["client_ip_address", "client_user_agent", "fbc", "fbp"]);
    expect(ev.user_data.fbc).toBe("fb.1.1795900000000.AbC_123"); // fbclid case preserved
    expect(ev.custom_data).toEqual({ trigger: "item_changed", template_id: "ember-oak", draft_ordinal: 1, first_for_session: true });
  });
  const lduEv = (ev: object) => ({ ...ev, data_processing_options: ["LDU"], data_processing_options_country: 0, data_processing_options_state: 0 });
  it("test_event_code only when META_TEST_EVENT_CODE is set, and never on Production", () => {
    const ev = buildCapiEvent({ name: "PageView", eventId: `pv:${PV}`, url: "https://pekkotv.com/", nowMs: 1e12, ip: null, ua: UA, fbp: null, fbc: null, custom: {} });
    expect(capiBody(ev, {})).toEqual({ data: [lduEv(ev)] });
    expect(capiBody(ev, { META_TEST_EVENT_CODE: "TEST123", VERCEL_ENV: "preview" })).toEqual({ data: [lduEv(ev)], test_event_code: "TEST123" });
    expect(capiBody(ev, { META_TEST_EVENT_CODE: "TEST123", VERCEL_ENV: "production" })).toEqual({ data: [lduEv(ev)] });
  });
  it("Limited Data Use on every CAPI event (country 0 / state 0) unless META_LDU=off", () => {
    const ev = buildCapiEvent({ name: "PageView", eventId: `pv:${PV}`, url: "https://pekkotv.com/", nowMs: 1e12, ip: null, ua: UA, fbp: null, fbc: null, custom: {} });
    expect(capiBody(ev, {}).data[0]).toMatchObject({ data_processing_options: ["LDU"], data_processing_options_country: 0, data_processing_options_state: 0 });
    expect(capiBody(ev, { META_LDU: "off" }).data[0].data_processing_options).toEqual([]);
  });
  it("internal test override: Preview + test code + flag + '+metatest' only", () => {
    const env = { VERCEL_ENV: "preview", META_TEST_EVENT_CODE: "TEST1", META_ALLOW_INTERNAL_TEST: "on" };
    expect(internalTestAllowed("qa+metatest1@mail.grokbot.com", env)).toBe(true);
    expect(internalTestAllowed("qa@mail.grokbot.com", env)).toBe(false);
    expect(internalTestAllowed("qa+metatest1@mail.grokbot.com", { ...env, VERCEL_ENV: "production" })).toBe(false);
    expect(internalTestAllowed("qa+metatest1@mail.grokbot.com", { ...env, META_TEST_EVENT_CODE: "" })).toBe(false);
    expect(internalTestAllowed("qa+metatest1@mail.grokbot.com", { ...env, META_ALLOW_INTERNAL_TEST: "" })).toBe(false);
    const live = { VERCEL_ENV: "preview", META_ALLOW_INTERNAL_TEST: "live" };
    expect(internalTestAllowed("qa+metatest2@example.com", live)).toBe(true);
    expect(internalTestAllowed("qa@example.com", live)).toBe(false);
    expect(internalTestAllowed("qa+metatest2@example.com", { ...live, VERCEL_ENV: "production" })).toBe(false);
    expect(internalTestAllowed("qa+metatest2@example.com", { VERCEL_ENV: "preview", META_ALLOW_INTERNAL_TEST: "on" })).toBe(false);
  });
});

describe("CAPI sender", () => {
  const ev = buildCapiEvent({ name: "PageView", eventId: `pv:${PV}`, url: "https://pekkotv.com/", nowMs: 1e12, ip: "203.0.113.9", ua: UA, fbp: null, fbc: null, custom: {} });
  it("sends nothing without a token", async () => {
    const f = vi.fn();
    expect(await sendCapi(ev, { env: {}, fetchImpl: f as unknown as typeof fetch })).toEqual({ ok: false, status: "skipped" });
    expect(f).not.toHaveBeenCalled();
  });
  it("posts to the Pekko pixel, retries 5xx with an identical body, never logs the token", async () => {
    const bodies: string[] = []; const urls: string[] = [];
    let n = 0;
    const f = vi.fn(async (url: string, init: RequestInit) => { urls.push(url); bodies.push(String(init.body)); n++; return new Response(JSON.stringify({ fbtrace_id: "Abc", events_received: 1, messages: [] }), { status: n < 2 ? 503 : 200 }); });
    const logs: string[] = [];
    const spy = [vi.spyOn(console, "info").mockImplementation((m) => { logs.push(String(m)); }), vi.spyOn(console, "warn").mockImplementation((m) => { logs.push(String(m)); })];
    const r = await sendCapi(ev, { env: { META_CAPI_ACCESS_TOKEN: "SECRET-TOKEN-VALUE" }, fetchImpl: f as unknown as typeof fetch, sleep: async () => undefined });
    spy.forEach((s) => s.mockRestore());
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
    expect(bodies[0]).toBe(bodies[1]);
    expect(urls[0]).toMatch(/^https:\/\/graph\.facebook\.com\/v\d+\.\d\/3361990140675171\/events\?access_token=/);
    expect(logs.join("\n")).not.toContain("SECRET-TOKEN-VALUE");
    expect(logs.join("\n")).toContain(`meta capi sent event=PageView id=pv:${PV} dpo=LDU/0/0 test=0 fbp=0 fbc=0 status=200 received=1 fbtrace=Abc`);
    expect(JSON.parse(bodies[0]).data[0]).toMatchObject({ data_processing_options: ["LDU"], data_processing_options_country: 0, data_processing_options_state: 0 });
    expect(bodies[0]).not.toContain("SECRET-TOKEN-VALUE");
  });
  it("does not retry 4xx", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 400 }));
    const spy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await sendCapi(ev, { env: { META_CAPI_ACCESS_TOKEN: "t" }, fetchImpl: f as unknown as typeof fetch, sleep: async () => undefined })).ok).toBe(false);
    spy.mockRestore();
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("meaningful customization (MenuCreationStarted / Completed)", () => {
  const items = [{ name: "Burrata", price: "$16" }, { name: "Charred octopus", price: "$19" }, { name: "Beef tartare", price: "$18" }];
  const tpl = { title: "Tonight", subtitle: "Small plates", featureTitle: "Happy hour", sections: [{ name: "Starters", items }] };
  const withItems = (it: { name: string; price: string; imageMediaId?: string }[]) => ({ ...tpl, sections: [{ name: "Starters", items: it }] });
  it("the untouched template (or whitespace/case, clearing, stock photos) never counts", () => {
    expect(customization(tpl, tpl)).toMatchObject({ meaningful: false, customized: 0, trigger: null });
    expect(customization(withItems(items.map((i) => ({ ...i, name: ` ${i.name.toUpperCase()} ` }))), tpl).meaningful).toBe(false);
    expect(customization({ ...tpl, title: "", subtitle: " " }, tpl).meaningful).toBe(false);
    expect(customization({ ...tpl, imageMediaId: "stock-coffee" }, tpl).meaningful).toBe(false);
    expect(customization({ ...tpl, title: " tonight " }, tpl).meaningful).toBe(false);
  });
  it("a changed price or name counts; an added item needs a name and a price", () => {
    expect(customization(withItems([{ name: "Burrata", price: "$15" }, ...items.slice(1)]), tpl)).toMatchObject({ customized: 1, changed: true, trigger: "item_changed" });
    expect(customization(withItems([...items, { name: "Tacos", price: "" }]), tpl).meaningful).toBe(false);
    expect(customization(withItems([...items, { name: "Tacos", price: "$4" }]), tpl)).toMatchObject({ customized: 1, added: true, trigger: "item_added" });
  });
  it("promo / simple boards qualify: edited headline or promo text, or an uploaded photo", () => {
    expect(customization({ ...tpl, title: "2x1 lattes today" }, tpl)).toMatchObject({ meaningful: true, textChanged: true, trigger: "text_changed" });
    expect(customization({ ...tpl, featureDetail: "Fri 4–6 pm" }, tpl).trigger).toBe("text_changed");
    expect(customization({ ...tpl, sections: [{ name: "Drinks", items }] }, tpl).trigger).toBe("text_changed");
    expect(customization({ ...tpl, imageMediaId: "guest:abc" }, tpl)).toMatchObject({ meaningful: true, trigger: "photo_added" });
    expect(customization(withItems([{ ...items[0], imageMediaId: "guest:x" }, ...items.slice(1)]), tpl).trigger).toBe("photo_added");
  });
  it("no minimum item count for Completed; the finish actions map to the spec values", () => {
    expect("minCustomizedItems" in MENU_COMPLETED).toBe(false);
    expect(MENU_COMPLETED.finishActions).toEqual({ save: "save", preview: "preview_full_screen", display: "continue_create_account", share: "continue_create_account", download: "continue_create_account" });
  });
});

describe("browser side", () => {
  class Store { m = new Map<string, string>(); get length() { return this.m.size; } key(i: number) { return [...this.m.keys()][i] ?? null; } getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } }
  let fetches: { url: string; body: Record<string, unknown>; cookie?: string }[];
  let fbq: unknown[][];
  let nav: Record<string, unknown>;
  let client: typeof import("@/lib/meta/client");
  const doc = { cookie: "", head: { appendChild: vi.fn() }, createElement: () => ({}) };
  // A cookie jar closer to a browser than a single string: several cookies, Max-Age=0 deletes, and an optional list of
  // Domain values the browser refuses (public suffixes).
  let jar: Map<string, string>; let refused: string[]; let setAttempts: string[];
  const installJar = () => {
    jar = new Map(); refused = []; setAttempts = [];
    Object.defineProperty(doc, "cookie", {
      configurable: true,
      get: () => [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
      set: (raw: string) => {
        const [pair, ...attrs] = raw.split(";").map((x) => x.trim());
        const i = pair.indexOf("="); const k = pair.slice(0, i); const v = pair.slice(i + 1);
        const dom = attrs.find((a) => /^domain=/i.test(a))?.slice(7);
        setAttempts.push(`${k}${dom ? `@${dom}` : ""}`);
        if (dom && refused.includes(dom)) return;
        if (attrs.some((a) => /^max-age=0$/i.test(a)) || v === "") jar.delete(k); else jar.set(k, v);
      },
    });
  };

  beforeEach(async () => {
    vi.resetModules();
    fetches = []; fbq = [];
    nav = {};
    installJar(); doc.head.appendChild.mockClear();
    vi.stubGlobal("window", { reload: vi.fn() });
    vi.stubGlobal("document", doc);
    vi.stubGlobal("navigator", nav);
    vi.stubGlobal("localStorage", new Store());
    vi.stubGlobal("sessionStorage", new Store());
    vi.stubGlobal("location", { href: "https://pekkotv.com/create", protocol: "https:", hostname: "pekkotv.com", reload: vi.fn() });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      fetches.push({ url, body, cookie: document.cookie });
      return new Response(JSON.stringify({ accepted: true, event_id: body.event_id }));
    }));
    client = await import("@/lib/meta/client");
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const grant = () => { doc.cookie = `${CONSENT_COOKIE}=g.1795900000`; };
  const editedDoc = { sections: [{ items: [{ name: "Tacos", price: "$4" }] }] };

  it("flags off (component not rendered): no request, no script, no banner", async () => {
    grant();
    expect(await client.metaSend("PageView", `pv:${PV}`)).toBeNull();
    client.metaDraftChanged(DRAFT, editedDoc, {}, "custom");
    client.metaPageView("/");
    await Promise.resolve();
    expect(fetches).toEqual([]);
    expect(doc.head.appendChild).not.toHaveBeenCalled();
    expect(client.bannerWanted("/")).toBe(false);
  });
  it("flags on but no consent: banner wanted, nothing sent", async () => {
    client.configureMeta({ pixel: true, capi: true });
    expect(client.bannerWanted("/")).toBe(true);
    expect(client.bannerWanted("/dashboard")).toBe(false);
    expect(await client.metaSend("PageView", `pv:${PV}`)).toBeNull();
    expect(fetches).toEqual([]);
  });
  it("GPC or DNT: no banner and nothing sent, even with a stored Allow", async () => {
    client.configureMeta({ pixel: true, capi: true });
    grant();
    nav.globalPrivacyControl = true;
    expect(client.bannerWanted("/")).toBe(false);
    expect(await client.metaSend("PageView", `pv:${PV}`)).toBeNull();
    nav.globalPrivacyControl = undefined; nav.doNotTrack = "1";
    expect(await client.metaSend("PageView", `pv:${PV}`)).toBeNull();
    expect(fetches).toEqual([]);
  });
  it("internal browsers and QA links send nothing", async () => {
    client.configureMeta({ pixel: true, capi: true });
    grant();
    localStorage.setItem("pekko_internal", "1");
    expect(await client.metaSend("PageView", `pv:${PV}`)).toBeNull();
    localStorage.removeItem("pekko_internal");
    (location as { href: string }).href = "https://pekkotv.com/?utm_campaign=pekko-qa-001";
    expect(await client.metaSend("PageView", `pv:${PV}`)).toBeNull();
    expect(fetches).toEqual([]);
  });
  it("with consent: asks the server, then fires the Pixel with the same id; once per draft", async () => {
    client.configureMeta({ pixel: true, capi: true });
    grant();
    (window as unknown as { fbq: unknown }).fbq = (...a: unknown[]) => { fbq.push(a); };
    const t = { title: "Tonight", sections: [{ items: [{ name: "Burrata", price: "$16" }] }] };
    client.metaDraftChanged(DRAFT, t, t, "ember-oak");
    await new Promise((r) => setTimeout(r, 0));
    expect(fetches).toEqual([]); // template content only: no event
    client.metaDraftChanged(DRAFT, editedDoc, {}, "ember-oak");
    await new Promise((r) => setTimeout(r, 0));
    client.metaDraftChanged(DRAFT, editedDoc, {}, "ember-oak");
    await new Promise((r) => setTimeout(r, 0));
    expect(fetches).toHaveLength(1);
    expect(fetches[0].url).toBe("/api/meta/event");
    expect(fetches[0].body).toMatchObject({ event_name: "MenuCreationStarted", event_id: `${DRAFT}:started`, custom: { trigger: "item_added", template_id: "ember-oak", draft_ordinal: 1, first_for_session: true } });
    expect(fbq).toEqual([["trackCustom", "MenuCreationStarted", { trigger: "item_added", template_id: "ember-oak", draft_ordinal: 1, first_for_session: true }, { eventID: `${DRAFT}:started` }]]);
  });
  it("Completed: one meaningful edit + a finish action fires once per draft; untouched template never fires", async () => {
    client.configureMeta({ pixel: true, capi: true });
    grant();
    (window as unknown as { fbq: unknown }).fbq = (...a: unknown[]) => { fbq.push(a); };
    const t = { title: "Tonight", sections: [{ items: [{ name: "Burrata", price: "$16" }] }] };
    client.metaFinishAction(DRAFT, t, t, "ember-oak", "preview");
    await new Promise((r) => setTimeout(r, 0));
    expect(fetches).toEqual([]);
    const promo = { ...t, title: "2x1 lattes" };
    client.metaFinishAction(DRAFT, promo, t, "ember-oak", "preview");
    await new Promise((r) => setTimeout(r, 0));
    client.metaFinishAction(DRAFT, promo, t, "ember-oak", "save");
    await new Promise((r) => setTimeout(r, 0));
    expect(fetches).toHaveLength(1);
    expect(fetches[0].body).toMatchObject({ event_name: "MenuCreationCompleted", event_id: `${DRAFT}:completed`, custom: { trigger_action: "preview_full_screen", is_guest: true } });
    // a reload (fresh module, same localStorage) does not send it again
    vi.resetModules();
    const again = await import("@/lib/meta/client");
    again.configureMeta({ pixel: true, capi: true });
    again.metaFinishAction(DRAFT, promo, t, "ember-oak", "display");
    await new Promise((r) => setTimeout(r, 0));
    expect(fetches).toHaveLength(1);
  });
  it("loads the Pixel with Limited Data Use before init, and turns a landing fbclid into _fbc on Allow", async () => {
    (location as { href: string }).href = "https://pekkotv.com/?fbclid=AbC_123";
    const calls: unknown[][] = [];
    (window as unknown as { fbq?: unknown }).fbq = undefined;
    client.configureMeta({ pixel: true, capi: true, ldu: true });
    client.setConsent("granted");
    expect(doc.cookie).toMatch(/_fbc=fb\.1\.\d{13}\.AbC_123/);
    client.loadPixel();
    const q = ((window as unknown as { fbq: { queue: unknown[][] } }).fbq.queue ?? []).map((a) => Array.from(a as ArrayLike<unknown>));
    calls.push(...q);
    const iLdu = calls.findIndex((c) => c[0] === "dataProcessingOptions");
    const iInit = calls.findIndex((c) => c[0] === "init");
    const f = (window as unknown as { fbq: { disablePushState?: boolean; allowDuplicatePageViews?: boolean } }).fbq;
    expect(f.disablePushState).toBe(true); // no automatic id-less PageView
    expect(f.allowDuplicatePageViews).toBe(true); // every route-change PageView (own id) is sent, not dropped as a repeat
    expect(calls[iLdu]).toEqual(["dataProcessingOptions", ["LDU"], 0, 0]);
    expect(iLdu).toBeGreaterThanOrEqual(0);
    expect(iLdu).toBeLessThan(iInit);
  });
  describe("_fbp / _fbc exist before the first server copy leaves", () => {
    const FBP = /^fb\.1\.\d{13}\.\d{10}$/;
    const allow = () => { client.configureMeta({ pixel: true, capi: true }); client.setConsent("granted"); };

    it("Allow creates _fbp in Meta's format, so the very first PageView request already carries it", async () => {
      allow();
      expect(jar.get("_fbp")).toMatch(FBP);
      const fbp = jar.get("_fbp")!;
      await client.metaSend("PageView", `pv:${PV}`);
      expect(fetches[0].cookie).toContain(`_fbp=${fbp}`);
      // and the server accepts exactly that shape
      const r = await decideMetaEvent(req({ event_name: "PageView", event_id: `pv:${PV}`, event_source_url: "https://pekkotv.com/", custom: {} }, headers({ cookie: `${GRANTED}; _fbp=${fbp}` })), deps());
      expect(r.accepted && r.capi?.user_data.fbp).toBe(fbp);
    });
    it("an Allow given on an earlier visit (cookie already stored, no click now) still gets _fbp before the first send", async () => {
      client.configureMeta({ pixel: true, capi: true });
      jar.set(CONSENT_COOKIE, "g.1795900000");
      expect(jar.has("_fbp")).toBe(false);
      await client.metaSend("PageView", `pv:${PV}`);
      expect(jar.get("_fbp")).toMatch(FBP);
      expect(fetches[0].cookie).toMatch(/_fbp=fb\.1\.\d{13}\.\d{10}/);
    });
    it("never replaces an existing _fbp or _fbc (the Pixel's own, or a previous visit's)", async () => {
      (location as { href: string }).href = "https://pekkotv.com/?fbclid=NewClick";
      client.configureMeta({ pixel: true, capi: true });
      jar.set("_fbp", "fb.1.1795800000000.1111111111");
      jar.set("_fbc", "fb.1.1795800000000.OldClick");
      client.setConsent("granted");
      await client.metaSend("PageView", `pv:${PV}`);
      expect(jar.get("_fbp")).toBe("fb.1.1795800000000.1111111111");
      expect(jar.get("_fbc")).toBe("fb.1.1795800000000.OldClick");
    });
    it("a landing fbclid becomes _fbc (case kept) before the first send, even if the Allow was stored earlier", async () => {
      (location as { href: string }).href = "https://pekkotv.com/create?utm_source=meta&fbclid=AbC_123";
      client.configureMeta({ pixel: true, capi: true });
      jar.set(CONSENT_COOKIE, "g.1795900000");
      await client.metaSend("PageView", `pv:${PV}`);
      expect(jar.get("_fbc")).toMatch(/^fb\.1\.\d{13}\.AbC_123$/);
      expect(fetches[0].cookie).toMatch(/_fbc=fb\.1\.\d{13}\.AbC_123/);
    });
    it("no fbclid, no _fbc invented", async () => {
      allow();
      await client.metaSend("PageView", `pv:${PV}`);
      expect(jar.has("_fbc")).toBe(false);
    });
    it("writes on the highest domain the browser accepts, falling back past a public suffix (vercel.app) like Meta's script", () => {
      (location as { hostname: string }).hostname = "pantalla-git-x.vercel.app";
      refused = [".vercel.app"];
      allow();
      expect(jar.get("_fbp")).toMatch(FBP);
      expect(setAttempts.filter((a) => a.startsWith("_fbp"))).toEqual(["_fbp@.vercel.app", "_fbp@.pantalla-git-x.vercel.app"]);
    });
    it("production host: one cookie on .pekkotv.com, set once", () => {
      allow();
      expect(setAttempts.filter((a) => a.startsWith("_fbp"))).toEqual(["_fbp@.pekkotv.com"]);
    });
    it("creates nothing without consent, on Reject, or under GPC/DNT; Withdraw clears both", async () => {
      client.configureMeta({ pixel: true, capi: true });
      await client.metaSend("PageView", `pv:${PV}`);
      client.setConsent("denied");
      expect([...jar.keys()].filter((k) => k.startsWith("_fb"))).toEqual([]);
      jar.clear(); jar.set(CONSENT_COOKIE, "g.1795900000");
      nav.globalPrivacyControl = true;
      await client.metaSend("PageView", `pv:${PV}`);
      expect(jar.has("_fbp")).toBe(false);
      nav.globalPrivacyControl = undefined;
      await client.metaSend("PageView", `pv:${PV}`);
      expect(jar.has("_fbp")).toBe(true);
      client.setConsent("denied"); // withdraw
      expect(jar.has("_fbp")).toBe(false);
      expect(jar.has("_fbc")).toBe(false);
    });
    it("internal browsers and QA links get no cookie either", async () => {
      client.configureMeta({ pixel: true, capi: true });
      jar.set(CONSENT_COOKIE, "g.1795900000");
      localStorage.setItem("pekko_internal", "1");
      await client.metaSend("PageView", `pv:${PV}`);
      expect(jar.has("_fbp")).toBe(false);
    });
  });
  describe("CompleteRegistration Pixel copy survives the redirect", () => {
    const USER = "11111111-2222-3333-4444-555555555555";
    const REG = `reg:${createHash("sha256").update(USER).digest("hex")}`;
    const session = () => localStorage.setItem("sb-abc-auth-token", JSON.stringify({ access_token: "jwt-not-real" }));
    const px = () => fbq.filter((c) => c[1] === "CompleteRegistration");
    const setup = () => {
      client.configureMeta({ pixel: true, capi: true });
      grant(); session();
      (window as unknown as { fbq: unknown }).fbq = (...a: unknown[]) => { fbq.push(a); };
    };
    it("sends the server copy, defers the Pixel, and fires it once on the next page with the same id", async () => {
      setup();
      client.metaCompleteRegistration(USER);
      await new Promise((r) => setTimeout(r, 20));
      expect(fetches).toHaveLength(1);
      expect(fetches[0].body).toMatchObject({ event_name: "CompleteRegistration", event_id: REG });
      expect(px()).toEqual([]); // not on the page that is about to be replaced
      expect(JSON.parse(localStorage.getItem("pk_meta_reg")!)).toMatchObject({ id: REG }); // marker: id and time only
      expect(localStorage.getItem("pk_meta_reg")).not.toContain("jwt-not-real");
      // next page (a fresh module, same storage): the MetaConsent effect calls this
      vi.resetModules();
      const next = await import("@/lib/meta/client");
      next.configureMeta({ pixel: true, capi: true });
      await next.metaResumeRegistration();
      await next.metaResumeRegistration();
      expect(px()).toEqual([["track", "CompleteRegistration", { status: true, registration_method: "email" }, { eventID: REG }]]);
      expect(fetches).toHaveLength(1); // the server already had it: no second request
      expect(localStorage.getItem("pk_meta_reg")).toBeNull();
      // a later duplicate sign-up signal never fires again
      next.metaCompleteRegistration(USER);
      await new Promise((r) => setTimeout(r, 20));
      await next.metaResumeRegistration();
      expect(px()).toHaveLength(1);
    });
    it("page unloaded before the answer: the next page asks again, treats already_fired as accepted, fires once", async () => {
      setup();
      vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => { fetches.push({ url: "/api/meta/event", body: JSON.parse(String(init.body)) }); throw new Error("unloaded"); }));
      client.metaCompleteRegistration(USER);
      await new Promise((r) => setTimeout(r, 20));
      expect(px()).toEqual([]);
      vi.resetModules();
      vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => { const b = JSON.parse(String(init.body)); fetches.push({ url: "/api/meta/event", body: b }); return new Response(JSON.stringify({ accepted: false, reason: "already_fired", event_id: b.event_id })); }));
      const next = await import("@/lib/meta/client");
      next.configureMeta({ pixel: true, capi: true });
      await next.metaResumeRegistration();
      await next.metaResumeRegistration();
      expect(fetches).toHaveLength(2);
      expect(fetches[1].body.event_id).toBe(REG);
      expect(px()).toHaveLength(1);
      expect(px()[0][3]).toEqual({ eventID: REG });
    });
    it("a refusal (internal account) drops the marker and never fires the Pixel", async () => {
      setup();
      vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => { const b = JSON.parse(String(init.body)); fetches.push({ url: "/api/meta/event", body: b }); return new Response(JSON.stringify({ accepted: false, reason: "internal", event_id: b.event_id })); }));
      client.metaCompleteRegistration(USER);
      await new Promise((r) => setTimeout(r, 20));
      await client.metaResumeRegistration();
      expect(px()).toEqual([]);
      expect(localStorage.getItem("pk_meta_reg")).toBeNull();
    });
    it("no consent, GPC, or a stale marker: nothing fires", async () => {
      setup();
      client.metaCompleteRegistration(USER);
      await new Promise((r) => setTimeout(r, 20));
      nav.globalPrivacyControl = true;
      await client.metaResumeRegistration();
      expect(px()).toEqual([]);
      nav.globalPrivacyControl = undefined;
      localStorage.setItem("pk_meta_reg", JSON.stringify({ id: REG, t: Date.now() - 11 * 60 * 1000 }));
      await client.metaResumeRegistration();
      expect(px()).toEqual([]);
      expect(localStorage.getItem("pk_meta_reg")).toBeNull();
    });
  });
  it("does not fire the Pixel when the server refuses", async () => {
    client.configureMeta({ pixel: true, capi: true });
    grant();
    (window as unknown as { fbq: unknown }).fbq = (...a: unknown[]) => { fbq.push(a); };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ accepted: false, reason: "no_consent" }))));
    expect(await client.metaSend("PageView", `pv:${PV}`)).toEqual({ accepted: false, reason: "no_consent" });
    expect(fbq).toEqual([]);
  });
});

describe("wiring", () => {
  it("the root layout renders the Meta component only when a flag is on", () => {
    const src = readFileSync("app/layout.tsx", "utf8");
    expect(src).toMatch(/metaActive\(meta\) \? <MetaConsentLoader/);
  });
  it("MenuCreationStarted is driven from the guest editor's change handler, not editor open", () => {
    const src = readFileSync("components/guest/guest-create.tsx", "utf8");
    expect(src).toMatch(/metaDraftChanged\(d\.draftId/);
  });
  it("the CAPI token is never referenced in client code", () => {
    for (const f of ["lib/meta/shared.ts", "lib/meta/client.ts", "components/meta/meta-consent.tsx", "components/meta/privacy-choices-link.tsx"]) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(/META_CAPI_ACCESS_TOKEN|META_TEST_EVENT_CODE|access_token=/);
    }
  });
  it("stripUrl keeps origin + path only", () => {
    expect(stripUrl("https://pekkotv.com/create?email=a@b.com#x", ["pekkotv.com"])).toBe("https://pekkotv.com/create");
  });
});
