import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as me } from "@/app/api/me/route";
import { POST as studioPost } from "@/app/api/layout-studio/route";
import { POST as assignBoard } from "@/app/api/layout-studio/assign/route";
import { GET as menusGet, POST as menusPost } from "@/app/api/menus/route";
import { PATCH as menuPatch } from "@/app/api/menus/[id]/route";
import { PATCH as displayPatch } from "@/app/api/displays/[id]/route";
import { GET as playerState } from "@/app/api/player/state/route";
import { accountSaveBody } from "@/lib/layout-account";
import { sampleLayout, type LayoutDocument } from "@/lib/layout-studio";
import { sampleMenu } from "@/lib/menu-templates";
import { setTestDb } from "@/lib/server/supabase";
import { sha256 } from "@/lib/server/crypto";
import { createFakeDb, type Store } from "./fake-db";

/**
 * PAN-38 board ticker (migration 0043, docs/ticker-api.md §6): saved with the board, published with it, shown on a
 * TV only while that board is on screen and only when the screen's own ticker is off. Ticker-only changes never
 * re-render the board, swap its image or bump a screen's content version.
 */
const previousFlag = process.env.LAYOUT_STUDIO;
const A = "11111111-1111-4111-8111-111111111111";
const TICKER = { enabled: true, message: "Two tacos $5 until 6 pm", speed: "normal", textColor: "#ffffff", backgroundColor: "#7a1f1f" };
let store: Store;
let account = "";

function req(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer token-a");
  if (init.body) headers.set("Content-Type", "application/json");
  return new Request(`http://localhost${url}`, { ...init, headers });
}
const save = async (mode: "draft" | "publish", menuId: string | null, document: LayoutDocument) => {
  const res = await studioPost(req("/api/layout-studio", { method: "POST", body: JSON.stringify(accountSaveBody({ mode, menuId, name: "Lunch", document })) }));
  return { status: res.status, body: await res.json() as { menuId: string; swapped?: boolean; tickerOnly?: boolean; code?: string } };
};
const patchMenu = (id: string, body: unknown) => menuPatch(req(`/api/menus/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const menu = (id: string) => store.menus.find((m) => m.id === id)!;
const withTicker = (doc: LayoutDocument, ticker: unknown = TICKER) => ({ ...doc, ticker } as LayoutDocument);

function screen() {
  const token = "t".repeat(40) + Math.random().toString(36).slice(2);
  const id = crypto.randomUUID();
  store.displays.push({ id, account_id: account, name: "TV", content_version: 0, assigned_playlist_id: null, assigned_media_id: null, status: "active", token_hash: sha256(token) });
  return { id, token };
}
const state = async (token: string) => (await playerState(new Request("http://localhost/api/player/state?v=", { headers: { "X-Display-Token": token } }))).json() as Promise<Record<string, unknown>>;

beforeEach(async () => {
  const fake = createFakeDb();
  store = fake.store;
  setTestDb(fake.client);
  process.env.LAYOUT_STUDIO = "1";
  fake.addUser("token-a", A, "cafe@example.com");
  expect((await me(req("/api/me"))).status).toBe(200);
  account = String(store.accounts.find((row) => row.owner_user_id === A)!.id);
});
afterEach(() => {
  setTestDb(null);
  if (previousFlag === undefined) delete process.env.LAYOUT_STUDIO;
  else process.env.LAYOUT_STUDIO = previousFlag;
});

describe("template/layout boards", () => {
  it("a board without a ticker saves and publishes exactly as before (no key, no column value)", async () => {
    const res = await save("publish", null, sampleLayout("two-column"));
    expect(res.status).toBe(200);
    expect(menu(res.body.menuId).content).not.toHaveProperty("ticker");
    expect(menu(res.body.menuId).ticker ?? null).toBeNull();
    // An off ticker with no message is dropped too.
    const off = await save("publish", res.body.menuId, withTicker(sampleLayout("two-column"), { enabled: false, message: "" }));
    expect(off.status).toBe(200);
    expect(menu(res.body.menuId).content).not.toHaveProperty("ticker");
  });

  it("publish stores the working copy and the published ticker; a draft changes only the working copy", async () => {
    const res = await save("publish", null, withTicker(sampleLayout("two-column")));
    expect(res.status).toBe(200);
    const row = menu(res.body.menuId);
    expect((row.content as Record<string, unknown>).ticker).toEqual(TICKER);
    expect(row.ticker).toMatchObject(TICKER);
    expect(typeof (row.ticker as { updatedAt?: string }).updatedAt).toBe("string");
    const draft = await save("draft", res.body.menuId, withTicker(sampleLayout("two-column"), { ...TICKER, message: "Draft only" }));
    expect(draft.status).toBe(200);
    expect((menu(res.body.menuId).content as { ticker: { message: string } }).ticker.message).toBe("Draft only");
    expect((menu(res.body.menuId).ticker as { message: string }).message).toBe(TICKER.message);
  });

  it("publishing a ticker-only change leaves the board image and every content version alone", async () => {
    const first = await save("publish", null, sampleLayout("two-column"));
    const id = first.body.menuId;
    const tv = screen();
    expect((await assignBoard(req("/api/layout-studio/assign", { method: "POST", body: JSON.stringify({ menuId: id, displayId: tv.id }) }))).status).toBe(200);
    const media = menu(id).media_id;
    const version = store.displays.find((d) => d.id === tv.id)!.content_version;
    const items = JSON.stringify(store.playlist_items);
    const res = await save("publish", id, withTicker(sampleLayout("two-column")));
    expect(res.status).toBe(200);
    expect(res.body.tickerOnly).toBe(true);
    expect(menu(id).media_id).toBe(media);
    expect(store.displays.find((d) => d.id === tv.id)!.content_version).toBe(version);
    expect(JSON.stringify(store.playlist_items)).toBe(items);
    expect(menu(id).ticker).toMatchObject(TICKER);
    // Turning it off is ticker-only as well.
    const off = await save("publish", id, withTicker(sampleLayout("two-column"), null));
    expect(off.body.tickerOnly).toBe(true);
    expect(menu(id).ticker ?? null).toBeNull();
    expect(menu(id).media_id).toBe(media);
  });

  it("a publish that leaves the ticker key out keeps the stored ticker; only null or {enabled:false} change it", async () => {
    const first = await save("publish", null, withTicker(sampleLayout("two-column")));
    const id = first.body.menuId;
    const stamp = (menu(id).ticker as { updatedAt: string }).updatedAt;
    // Same board, key missing (an older client): nothing changes.
    const same = await save("publish", id, sampleLayout("two-column"));
    expect(same.status).toBe(200);
    expect(menu(id).ticker).toMatchObject(TICKER);
    expect((menu(id).ticker as { updatedAt: string }).updatedAt).toBe(stamp);
    expect((menu(id).content as Record<string, unknown>).ticker).toEqual(TICKER);
    // A real board edit with the key missing re-renders but still keeps the ticker.
    const edit = await save("publish", id, { ...sampleLayout("two-column"), title: "Edited by an older client" });
    expect(edit.status).toBe(200);
    expect(edit.body.tickerOnly).toBeUndefined();
    expect(menu(id).ticker).toMatchObject(TICKER);
    expect((menu(id).content as Record<string, unknown>).ticker).toEqual(TICKER);
    // A draft with the key missing keeps the working copy too, and never touches the published one.
    expect((await save("draft", id, sampleLayout("two-column"))).status).toBe(200);
    expect((menu(id).content as Record<string, unknown>).ticker).toEqual(TICKER);
    expect(menu(id).ticker).toMatchObject(TICKER);
    // Explicit {enabled:false} turns it off and keeps the message.
    const off = await save("publish", id, withTicker({ ...sampleLayout("two-column"), title: "Edited by an older client" }, { ...TICKER, enabled: false }));
    expect(off.status).toBe(200);
    expect(menu(id).ticker).toMatchObject({ enabled: false, message: TICKER.message });
    // Explicit null clears it.
    expect((await save("publish", id, withTicker({ ...sampleLayout("two-column"), title: "Edited by an older client" }, null))).status).toBe(200);
    expect(menu(id).ticker ?? null).toBeNull();
    // With nothing stored, a missing key stays missing.
    expect((await save("publish", id, { ...sampleLayout("two-column"), title: "Edited by an older client" })).status).toBe(200);
    expect(menu(id).ticker ?? null).toBeNull();
    expect(menu(id).content).not.toHaveProperty("ticker");
  });

  it("a board edit together with a ticker change publishes normally (new image)", async () => {
    const first = await save("publish", null, sampleLayout("two-column"));
    const id = first.body.menuId;
    const media = menu(id).media_id;
    const res = await save("publish", id, withTicker({ ...sampleLayout("two-column"), title: "New title" }));
    expect(res.status).toBe(200);
    expect(res.body.tickerOnly).toBeUndefined();
    expect(menu(id).media_id).not.toBe(media);
    expect(menu(id).ticker).toMatchObject(TICKER);
  });

  it("refuses an unreadable or too-long ticker with the PAN-37 codes", async () => {
    const low = await save("publish", null, withTicker(sampleLayout("two-column"), { ...TICKER, textColor: "#777777", backgroundColor: "#888888" }));
    expect(low.status).toBe(400);
    expect(low.body.code).toBe("ticker_contrast");
    const long = await save("publish", null, withTicker(sampleLayout("two-column"), { ...TICKER, message: "x".repeat(201) }));
    expect(long.body.code).toBe("ticker_message");
    expect(store.menus).toHaveLength(0);
  });

  it("PATCH /api/menus/:id { ticker } alone updates both copies without a re-render", async () => {
    const first = await save("publish", null, sampleLayout("two-column"));
    const id = first.body.menuId;
    const media = menu(id).media_id;
    const res = await patchMenu(id, { ticker: TICKER });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id, ticker: TICKER });
    expect(menu(id).media_id).toBe(media);
    expect((menu(id).content as Record<string, unknown>).ticker).toEqual(TICKER);
    const list = await (await menusGet(req("/api/menus"))).json() as { menus: { id: string; ticker: unknown }[] };
    expect(list.menus.find((m) => m.id === id)!.ticker).toMatchObject(TICKER);
    expect((await patchMenu(id, { ticker: null })).status).toBe(200);
    expect(menu(id).ticker).toBeNull();
    expect(menu(id).content).not.toHaveProperty("ticker");
  });
});

describe("classic boards", () => {
  it("POST and PATCH take an optional ticker; PATCH { ticker } alone never re-renders; clients that omit it keep it", async () => {
    const created = await menusPost(req("/api/menus", { method: "POST", body: JSON.stringify({ name: "Classic", template: "fresh", content: sampleMenu(), ticker: TICKER }) }));
    expect(created.status).toBe(201);
    const { id } = await created.json() as { id: string };
    expect(menu(id).ticker).toMatchObject(TICKER);
    const media = menu(id).media_id;
    expect((await patchMenu(id, { ticker: { ...TICKER, message: "New line" } })).status).toBe(200);
    expect(menu(id).media_id).toBe(media);
    expect((menu(id).ticker as { message: string }).message).toBe("New line");
    // An older client (no `ticker` key) edits the content: the ticker stays.
    expect((await patchMenu(id, { content: sampleMenu() })).status).toBe(200);
    expect((menu(id).ticker as { message: string }).message).toBe("New line");
    expect((await patchMenu(id, { ticker: { ...TICKER, speed: "warp" } })).status).toBe(400);
  });
});

describe("player poll", () => {
  it("sends boardTickers only when a board has one on and the screen's own ticker is off", async () => {
    const plain = screen();
    expect(await state(plain.token)).not.toHaveProperty("boardTickers");
    const first = await save("publish", null, withTicker(sampleLayout("two-column")));
    const id = first.body.menuId;
    const tv = screen();
    expect((await assignBoard(req("/api/layout-studio/assign", { method: "POST", body: JSON.stringify({ menuId: id, displayId: tv.id }) }))).status).toBe(200);
    const body = await state(tv.token);
    const boards = body.boardTickers as Record<string, { message: string; pixelsPerSecond: number }>;
    expect(boards[String(menu(id).media_id)]).toMatchObject({ message: TICKER.message, pixelsPerSecond: 150, heightRatio: 0.085 });
    expect(body).not.toHaveProperty("ticker");
    // The board's image is the playlist item the TV shows.
    const playlist = body.playlist as { items: { mediaId: string }[] } | undefined;
    if (playlist) expect(playlist.items.map((i) => i.mediaId)).toContain(String(menu(id).media_id));
    // Screen ticker on: it wins, and the board tickers are not sent.
    const on = await displayPatch(req(`/api/displays/${tv.id}`, { method: "PATCH", body: JSON.stringify({ ticker: { ...TICKER, message: "Screen wins" } }) }), { params: Promise.resolve({ id: tv.id }) });
    expect(on.status).toBe(200);
    const screenOn = await state(tv.token);
    expect(screenOn).toMatchObject({ ticker: { message: "Screen wins" } });
    expect(screenOn).not.toHaveProperty("boardTickers");
    // Board ticker off again: no key at all.
    await displayPatch(req(`/api/displays/${tv.id}`, { method: "PATCH", body: JSON.stringify({ ticker: null }) }), { params: Promise.resolve({ id: tv.id }) });
    expect((await patchMenu(id, { ticker: null })).status).toBe(200);
    const none = await state(tv.token);
    expect(none).not.toHaveProperty("boardTickers");
    expect(none).not.toHaveProperty("ticker");
  });

  it("keeps working before 0043: saves, publishes and polls with no ticker", async () => {
    store.missingColumns.add("ticker");
    const res = await save("publish", null, withTicker(sampleLayout("two-column")));
    expect(res.status).toBe(200);
    const tv = screen();
    const body = await state(tv.token);
    expect(body).not.toHaveProperty("boardTickers");
    const list = await menusGet(req("/api/menus"));
    expect(list.status).toBe(200);
  });
});
