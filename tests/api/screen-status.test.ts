import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setTestDb } from "@/lib/server/supabase";
import { POST as createPair } from "@/app/api/player/pair/route";
import { POST as claimPair } from "@/app/api/displays/pair/route";
import { POST as pairStatus } from "@/app/api/player/pair/status/route";
import { GET as overview } from "@/app/api/overview/route";
import { GET as listDisplays } from "@/app/api/displays/route";
import { presenceCounts } from "@/lib/server/analytics";
import { HEARTBEAT_SECONDS, ONLINE_MS } from "@/lib/server/limits";
import { createFakeDb, type Store } from "./fake-db";

// PAN-42: how a screen's online state is decided, and that every count agrees with My Screens.

let store: Store;
beforeEach(() => {
  const fake = createFakeDb();
  store = fake.store;
  setTestDb(fake.client);
  fake.addUser("token-a", "11111111-1111-4111-8111-111111111111", "cafe@example.com");
});
afterAll(() => setTestDb(null));

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
async function call(handler: Handler, url: string, init: RequestInit = {}) {
  const res = await handler(new Request(url, init), { params: Promise.resolve({ id: "x" }) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const as = (token: string, init: RequestInit = {}): RequestInit => ({ ...init, headers: { Authorization: `Bearer ${token}` } });

/** A screen the dashboard created; `collect` = the TV picked up its token. */
async function screen(name: string, collect: boolean) {
  const created = await call(createPair, "http://localhost/api/player/pair", { method: "POST", body: "{}" });
  const session = created.body as { sessionId: string; code: string; secret: string };
  const claimed = await call(claimPair, "http://localhost/api/displays/pair", as("token-a", { method: "POST", body: JSON.stringify({ code: session.code, name }) }));
  if (collect) await call(pairStatus, "http://localhost/api/player/pair/status", { method: "POST", body: JSON.stringify({ sessionId: session.sessionId, secret: session.secret }) });
  return store.displays.find((d) => d.id === claimed.body.id)!;
}
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

describe("screen status contract", () => {
  it("online window is wide enough for a throttled background tab (one poll a minute) plus a skipped heartbeat write", () => {
    expect(ONLINE_MS).toBe(90_000);
    // Heartbeats are written at most every HEARTBEAT_SECONDS; a poll that lands just inside it is skipped, so the worst
    // normal gap is two polls. A hidden browser tab polls about once a minute, and the write is never skipped then.
    expect(ONLINE_MS).toBeGreaterThan(60_000 + 20_000);
    expect(ONLINE_MS).toBeGreaterThan(2 * HEARTBEAT_SECONDS * 1000);
  });

  it("a screen that polled 80 s ago is online, one that polled 100 s ago is offline, and a TV is needed for either", async () => {
    const live = await screen("Live", true);
    live.last_seen_at = ago(80_000);
    const late = await screen("Late", true);
    late.last_seen_at = ago(100_000);
    const list = await call(listDisplays, "http://localhost/api/displays", as("token-a"));
    const byName = Object.fromEntries((list.body as { name: string; online: boolean; connected: boolean }[]).map((d) => [d.name, d]));
    expect(byName.Live).toMatchObject({ connected: true, online: true });
    expect(byName.Late).toMatchObject({ connected: true, online: false });
  });

  it("GET /api/overview counts paired screens only: a screen waiting for its TV is not offline, a just-unpaired one is not online", async () => {
    const live = await screen("Live", true);
    live.last_seen_at = ago(5_000);
    const down = await screen("Down", true);
    down.last_seen_at = ago(3_600_000);
    await screen("Waiting for TV", false); // claimed, TV has not collected its token
    const unpaired = await screen("Unpaired", true);
    unpaired.token_hash = null; // the TV was disconnected a moment ago
    unpaired.last_seen_at = ago(5_000);

    const home = await call(overview, "http://localhost/api/overview", as("token-a"));
    expect(home.status).toBe(200);
    expect(home.body).toMatchObject({ screens: 4, online: 1, offline: 1 });
    expect(Object.keys(home.body).sort()).toEqual(["activeSchedules", "media", "offline", "online", "playlists", "screens"]);

    // The same answer as the list the dashboard and the phone show.
    const list = (await call(listDisplays, "http://localhost/api/displays", as("token-a"))).body as { connected: boolean; online: boolean }[];
    expect(list.filter((d) => d.connected && d.online).length).toBe(home.body.online);
    expect(list.filter((d) => d.connected && !d.online).length).toBe(home.body.offline);
  });
});

describe("analytics presenceCounts", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  const at = (s: number) => new Date(now - s * 1000).toISOString();
  it("splits online, offline and no-TV so they add up to the total", () => {
    const counts = presenceCounts([
      { last_seen_at: at(10), token_hash: "h" },   // playing now
      { last_seen_at: at(89), token_hash: "h" },   // just inside the window
      { last_seen_at: at(91), token_hash: "h" },   // just outside
      { last_seen_at: at(86_400 * 3), token_hash: "h" }, // gone for days
      { last_seen_at: null, token_hash: null },    // never paired
      { last_seen_at: at(10), token_hash: null },  // just unpaired: not a live player
      { last_seen_at: at(10) },                    // older callers without token_hash count as paired
    ], now);
    expect(counts).toEqual({ total: 7, online: 3, offline: 2, neverConnected: 2 });
    expect(counts.online + counts.offline + counts.neverConnected).toBe(counts.total);
  });
  it("keeps the same keys in the same order", () => {
    expect(Object.keys(presenceCounts([], now))).toEqual(["total", "online", "offline", "neverConnected"]);
  });
});

describe("poll interval stays inside the online window", () => {
  it("never asks a TV to poll slower than the server allows, whatever PLAYER_POLL_MS says", async () => {
    const { playerPollMs, PLAYER_POLL_MAX_MS } = await import("@/lib/server/limits");
    const saved = process.env.PLAYER_POLL_MS;
    try {
      delete process.env.PLAYER_POLL_MS;
      expect(playerPollMs()).toBe(30_000);
      process.env.PLAYER_POLL_MS = "120000";
      expect(playerPollMs()).toBe(PLAYER_POLL_MAX_MS);
      process.env.PLAYER_POLL_MS = "1000";
      expect(playerPollMs()).toBe(5_000);
      process.env.PLAYER_POLL_MS = "20000";
      expect(playerPollMs()).toBe(20_000);
    } finally {
      if (saved === undefined) delete process.env.PLAYER_POLL_MS; else process.env.PLAYER_POLL_MS = saved;
    }
    // Half the window is the most a hidden tab (about one poll a minute) can add on top of.
    expect(PLAYER_POLL_MAX_MS * 2).toBeLessThanOrEqual(ONLINE_MS);
  });
});
