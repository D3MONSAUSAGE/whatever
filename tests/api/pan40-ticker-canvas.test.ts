import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as me } from "@/app/api/me/route";
import { POST as studioPost } from "@/app/api/layout-studio/route";
import { POST as assignBoard } from "@/app/api/layout-studio/assign/route";
import { PATCH as menuPatch } from "@/app/api/menus/[id]/route";
import { accountSaveBody } from "@/lib/layout-account";
import { type LayoutDocument } from "@/lib/layout-studio";
import { MENU_DESIGNS, designDocument } from "@/lib/menu-designs";
import { setTestDb } from "@/lib/server/supabase";
import { sha256 } from "@/lib/server/crypto";
import { createFakeDb, type Store } from "./fake-db";

/**
 * PAN-40: a template board with its ticker on is drawn on the wider ticker canvas (2158×1080), so the TV shows it edge
 * to edge above the band. Turning the ticker on or off is therefore a real publish; changing only its message, speed
 * or colors stays ticker-only; the full-screen image comes back when it is turned off (also through the API).
 */
const previousFlag = process.env.LAYOUT_STUDIO;
const A = "11111111-1111-4111-8111-111111111111";
const TICKER = { enabled: true, message: "hello guys today we have alot of specials", speed: "normal", textColor: "#ffffff", backgroundColor: "#111816" };
let store: Store;
let account = "";
const design = () => designDocument(MENU_DESIGNS.find((d) => d.id === "smokehouse-bbq")!);

function req(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer token-a");
  if (init.body) headers.set("Content-Type", "application/json");
  return new Request(`http://localhost${url}`, { ...init, headers });
}
const save = async (mode: "draft" | "publish", menuId: string | null, document: LayoutDocument) => {
  const res = await studioPost(req("/api/layout-studio", { method: "POST", body: JSON.stringify(accountSaveBody({ mode, menuId, name: "Rib board", document })) }));
  return { status: res.status, body: await res.json() as { menuId: string; swapped?: boolean; tickerOnly?: boolean } };
};
const patchMenu = (id: string, body: unknown) => menuPatch(req(`/api/menus/${id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const menu = (id: string) => store.menus.find((m) => m.id === id)!;
const size = (mediaId: unknown) => { const m = store.media.find((row) => row.id === mediaId)!; return { width: m.width, height: m.height }; };
const withTicker = (doc: LayoutDocument, ticker: unknown = TICKER) => ({ ...doc, ticker } as LayoutDocument);
function screen() {
  const token = "t".repeat(40) + Math.random().toString(36).slice(2);
  const id = crypto.randomUUID();
  store.displays.push({ id, account_id: account, name: "TV", content_version: 0, assigned_playlist_id: null, assigned_media_id: null, status: "active", token_hash: sha256(token) });
  return { id, token };
}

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

describe("ticker canvas", () => {
  it("a template board with the ticker on is drawn 2158×1080; without it, exactly 1920×1080 as before", async () => {
    const plain = await save("publish", null, design());
    expect(plain.status).toBe(200);
    expect(size(menu(plain.body.menuId).media_id)).toEqual({ width: 1920, height: 1080 });
    const wide = await save("publish", null, withTicker(design()));
    expect(wide.status).toBe(200);
    expect(size(menu(wide.body.menuId).media_id)).toEqual({ width: 2158, height: 1080 });
    // A ticker that is off (message kept) is the full-screen board.
    const off = await save("publish", null, withTicker(design(), { ...TICKER, enabled: false }));
    expect(size(menu(off.body.menuId).media_id)).toEqual({ width: 1920, height: 1080 });
  });

  it("turning the ticker on or off re-draws and republishes; message/speed/color changes stay ticker-only", async () => {
    const first = await save("publish", null, design());
    const id = first.body.menuId;
    const tv = screen();
    expect((await assignBoard(req("/api/layout-studio/assign", { method: "POST", body: JSON.stringify({ menuId: id, displayId: tv.id }) }))).status).toBe(200);
    const plainMedia = menu(id).media_id;
    const v0 = store.displays.find((d) => d.id === tv.id)!.content_version;

    const on = await save("publish", id, withTicker(design()));
    expect(on.body.tickerOnly).not.toBe(true);
    expect(menu(id).media_id).not.toBe(plainMedia);
    expect(size(menu(id).media_id)).toEqual({ width: 2158, height: 1080 });
    expect(menu(id).ticker).toMatchObject(TICKER);
    const v1 = store.displays.find((d) => d.id === tv.id)!.content_version;
    expect(Number(v1)).toBeGreaterThan(Number(v0));

    const wideMedia = menu(id).media_id;
    const edit = await save("publish", id, withTicker(design(), { ...TICKER, message: "New message", speed: "fast", backgroundColor: "#7a1f1f" }));
    expect(edit.body.tickerOnly).toBe(true);
    expect(menu(id).media_id).toBe(wideMedia);
    expect(store.displays.find((d) => d.id === tv.id)!.content_version).toBe(v1);
    expect(menu(id).ticker).toMatchObject({ message: "New message", speed: "fast" });

    const off = await save("publish", id, withTicker(design(), { ...TICKER, enabled: false }));
    expect(off.body.tickerOnly).not.toBe(true);
    expect(size(menu(id).media_id)).toEqual({ width: 1920, height: 1080 });
    expect(Number(store.displays.find((d) => d.id === tv.id)!.content_version)).toBeGreaterThan(Number(v1));
  });

  it("a board published with the ticker on before this change is re-drawn by the next publish, even if only the message changed", async () => {
    const first = await save("publish", null, withTicker(design()));
    const id = first.body.menuId;
    // What the old build stored: a 1920×1080 image under a ticker-on board.
    const media = store.media.find((row) => row.id === menu(id).media_id)!;
    media.width = 1920; media.height = 1080;
    const edit = await save("publish", id, withTicker(design(), { ...TICKER, message: "Edited" }));
    expect(edit.body.tickerOnly).not.toBe(true);
    expect(size(menu(id).media_id)).toEqual({ width: 2158, height: 1080 });
  });

  it("PATCH /api/menus/:id { ticker } off on a ticker-canvas board gives the screens the full-screen image back", async () => {
    const first = await save("publish", null, withTicker(design()));
    const id = first.body.menuId;
    expect(size(menu(id).media_id)).toEqual({ width: 2158, height: 1080 });
    const res = await patchMenu(id, { ticker: { ...TICKER, enabled: false } });
    expect(res.status).toBe(200);
    expect(menu(id).ticker).toMatchObject({ enabled: false });
    expect(size(menu(id).media_id)).toEqual({ width: 1920, height: 1080 });
    // A message-only change through the API never redraws.
    const media = menu(id).media_id;
    const same = await patchMenu(id, { ticker: { ...TICKER, enabled: false, message: "other" } });
    expect(same.status).toBe(200);
    expect(menu(id).media_id).toBe(media);
  });
});
