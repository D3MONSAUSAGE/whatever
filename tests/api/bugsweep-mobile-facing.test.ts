import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestDb } from "@/lib/server/supabase";

// Lets one test make the locations lookup fail; otherwise the real loader runs.
const locationsFail = { on: false };
vi.mock("@/lib/server/locations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/server/locations")>();
  return {
    ...actual,
    loadLocations: async (accountId: string) => (locationsFail.on ? ("error" as const) : actual.loadLocations(accountId)),
  };
});
import { setScheduleClock } from "@/lib/server/schedule";
import { GET as me } from "@/app/api/me/route";
import { POST as createPair } from "@/app/api/player/pair/route";
import { POST as pairStatus } from "@/app/api/player/pair/status/route";
import { GET as playerState } from "@/app/api/player/state/route";
import { POST as claimPair } from "@/app/api/displays/pair/route";
import { PATCH as updateDisplay } from "@/app/api/displays/[id]/route";
import { POST as uploadMedia } from "@/app/api/media/route";
import { POST as createPlaylist } from "@/app/api/playlists/route";
import { PATCH as savePlaylist } from "@/app/api/playlists/[id]/route";
import { POST as snapshotPlaylist } from "@/app/api/playlists/[id]/snapshot/route";
import { PATCH as updateLocation } from "@/app/api/locations/[id]/route";
import { POST as createGroup } from "@/app/api/screen-groups/route";
import { POST as createSchedule } from "@/app/api/schedules/route";
import { POST as publishScreens } from "@/app/api/displays/publish/route";
import { GET as listPromos } from "@/app/api/promos/route";
import { publishImpact, type PublishScreen } from "@/lib/server/screen-publish";
import { createFakeDb, type Store } from "./fake-db";
import { jpeg } from "../helpers/bytes";

let store: Store;

beforeEach(() => {
  const fake = createFakeDb();
  store = fake.store;
  setTestDb(fake.client);
  setScheduleClock(null);
  fake.addUser("token-a", "11111111-1111-4111-8111-111111111111", "cafe@example.com");
});

afterEach(() => {
  setScheduleClock(null);
  vi.useRealTimers();
  locationsFail.on = false;
});
afterAll(() => setTestDb(null));

function auth(token: string, init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return { ...init, headers };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsonBody = any;
type RouteHandler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;

async function call(handler: RouteHandler, url: string, init?: RequestInit, id?: string) {
  const res = await handler(new Request(url, init), { params: Promise.resolve({ id: id ?? "missing" }) });
  const body = await res.json().catch(() => null);
  return { status: res.status, body: body as JsonBody };
}

async function upload(name: string) {
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(jpeg(80, 60))]), "image.bin");
  form.set("name", name);
  return call(uploadMedia, "http://localhost/api/media", auth("token-a", { method: "POST", body: form }));
}

async function pairScreen(name: string) {
  const created = await call(createPair, "http://localhost/api/player/pair", { method: "POST", body: "{}" });
  const { sessionId, code, secret } = created.body as { sessionId: string; code: string; secret: string };
  const claimed = await call(claimPair, "http://localhost/api/displays/pair", auth("token-a", {
    method: "POST",
    body: JSON.stringify({ code, name }),
  }));
  const paired = await call(pairStatus, "http://localhost/api/player/pair/status", {
    method: "POST",
    body: JSON.stringify({ sessionId, secret }),
  });
  return { displayId: claimed.body.id as string, token: paired.body.token as string };
}

async function publishedPlaylist(name: string, mediaId: string) {
  const made = await call(createPlaylist, "http://localhost/api/playlists", auth("token-a", {
    method: "POST",
    body: JSON.stringify({ name }),
  }));
  const id = made.body.id as string;
  await call(savePlaylist, `http://localhost/api/playlists/${id}`, auth("token-a", {
    method: "PATCH",
    body: JSON.stringify({ name, transition: "none", defaultDurationMs: 1000, items: [{ mediaId, durationMs: 1000 }] }),
  }), id);
  const snap = await call(snapshotPlaylist, `http://localhost/api/playlists/${id}/snapshot`, auth("token-a", { method: "POST" }), id);
  expect(snap.status).toBe(200);
  return id;
}

async function preview(playlistId: string, displayIds: string[]) {
  return call(publishScreens, "http://localhost/api/displays/publish", auth("token-a", {
    method: "POST",
    body: JSON.stringify({ playlistId, displayIds, commit: false }),
  }));
}

describe("publish preview: overriddenBySchedule", () => {
  it("#4 judges the schedule in the screen's own location time zone, not UTC", async () => {
    await call(me, "http://localhost/api/me", auth("token-a"));
    const { displayId } = await pairScreen("Front counter");
    const special = await upload("special.png");
    const playlistId = await publishedPlaylist("Lunch specials", special.body.id as string);
    const other = await upload("other.png");
    const target = await publishedPlaylist("Everyday", other.body.id as string);
    const locationId = store.displays[0].location_id as string;
    await call(updateLocation, `http://localhost/api/locations/${locationId}`, auth("token-a", {
      method: "PATCH",
      body: JSON.stringify({ timezone: "America/Los_Angeles" }),
    }), locationId);
    const made = await call(createSchedule, "http://localhost/api/schedules", auth("token-a", {
      method: "POST",
      body: JSON.stringify({ name: "Weekday lunch", playlistId, displayId, weekdays: [3], startTime: "11:00", endTime: "14:00" }),
    }));
    expect(made.status).toBe(201);

    // 18:30 UTC = 11:30 in Los Angeles (PDT): the lunch schedule is playing, so the preview must warn.
    setScheduleClock(() => new Date("2026-10-28T18:30:00.000Z"));
    const lunch = await preview(target, [displayId]);
    expect(lunch.status).toBe(200);
    expect(lunch.body.overriddenBySchedule).toEqual([{ id: displayId, name: "Front counter", scheduleName: "Weekday lunch" }]);

    // 12:30 UTC = 05:30 in Los Angeles: nothing scheduled. In UTC 12:30 is inside 11:00-14:00, which is what the old code saw.
    setScheduleClock(() => new Date("2026-10-28T12:30:00.000Z"));
    const morning = await preview(target, [displayId]);
    expect(morning.status).toBe(200);
    expect(morning.body.overriddenBySchedule).toEqual([]);
    // Same shape as before.
    expect(Object.keys(morning.body).sort()).toEqual(["affected", "commit", "kept", "offline", "overriddenBySchedule", "playlistId", "replace", "willBeCleared"]);
  });

  it("#5 lists a screen whose screen-group schedule is the winner", async () => {
    await call(me, "http://localhost/api/me", auth("token-a"));
    const { displayId } = await pairScreen("Front counter");
    const special = await upload("special.png");
    const playlistId = await publishedPlaylist("Lunch specials", special.body.id as string);
    const other = await upload("other.png");
    const target = await publishedPlaylist("Everyday", other.body.id as string);
    const group = await call(createGroup, "http://localhost/api/screen-groups", auth("token-a", {
      method: "POST",
      body: JSON.stringify({ name: "Floor", displayIds: [displayId] }),
    }));
    expect(group.status).toBe(201);
    const made = await call(createSchedule, "http://localhost/api/schedules", auth("token-a", {
      method: "POST",
      body: JSON.stringify({ name: "Group lunch", playlistId, groupId: group.body.id, weekdays: [3], startTime: "11:00", endTime: "14:00" }),
    }));
    expect(made.status).toBe(201);
    // Main location is UTC, so 12:30 UTC is inside the window.
    setScheduleClock(() => new Date("2026-10-28T12:30:00.000Z"));
    const res = await preview(target, [displayId]);
    expect(res.status).toBe(200);
    expect(res.body.overriddenBySchedule).toEqual([{ id: displayId, name: "Front counter", scheduleName: "Group lunch" }]);
  });

  it("#4 fallback: if the locations lookup fails, the preview still works and judges schedules in UTC", async () => {
    await call(me, "http://localhost/api/me", auth("token-a"));
    const { displayId } = await pairScreen("Front counter");
    const special = await upload("special.png");
    const playlistId = await publishedPlaylist("Lunch specials", special.body.id as string);
    const other = await upload("other.png");
    const target = await publishedPlaylist("Everyday", other.body.id as string);
    const locationId = store.displays[0].location_id as string;
    await call(updateLocation, `http://localhost/api/locations/${locationId}`, auth("token-a", {
      method: "PATCH",
      body: JSON.stringify({ timezone: "America/Los_Angeles" }),
    }), locationId);
    const made = await call(createSchedule, "http://localhost/api/schedules", auth("token-a", {
      method: "POST",
      body: JSON.stringify({ name: "Weekday lunch", playlistId, displayId, weekdays: [3], startTime: "11:00", endTime: "14:00" }),
    }));
    expect(made.status).toBe(201);

    locationsFail.on = true;
    // 12:30 UTC is inside the 11:00-14:00 window in UTC (05:30 in Los Angeles): the UTC fallback warns.
    setScheduleClock(() => new Date("2026-10-28T12:30:00.000Z"));
    const utcLunch = await preview(target, [displayId]);
    expect(utcLunch.status).toBe(200);
    expect(utcLunch.body.overriddenBySchedule).toEqual([{ id: displayId, name: "Front counter", scheduleName: "Weekday lunch" }]);
    // 18:30 UTC (11:30 in Los Angeles) is outside the window in UTC: no warning.
    setScheduleClock(() => new Date("2026-10-28T18:30:00.000Z"));
    const utcEvening = await preview(target, [displayId]);
    expect(utcEvening.status).toBe(200);
    expect(utcEvening.body.overriddenBySchedule).toEqual([]);
    // Lookup working again: the location's own zone is used.
    locationsFail.on = false;
    const local = await preview(target, [displayId]);
    expect(local.status).toBe(200);
    expect(local.body.overriddenBySchedule).toEqual([{ id: displayId, name: "Front counter", scheduleName: "Weekday lunch" }]);
  });

  it("#5 unit: group winners are included, screens without a schedule are not", () => {
    const selected: PublishScreen[] = [
      { id: "a", name: "Counter", playlistId: null, online: true, scheduleName: "Group lunch", scheduleTarget: "group" },
      { id: "b", name: "Patio", playlistId: null, online: true, scheduleName: null, scheduleTarget: null },
    ];
    expect(publishImpact("p", selected, []).overriddenBySchedule.map((s) => s.id)).toEqual(["a"]);
  });
});

describe("#2 player state: refresh=1 for a single assigned image", () => {
  it("returns a fresh signed link when the version is unchanged and refresh=1 is sent", async () => {
    await call(me, "http://localhost/api/me", auth("token-a"));
    const { displayId, token } = await pairScreen("Front counter");
    const image = await upload("lunch.png");
    await call(updateDisplay, `http://localhost/api/displays/${displayId}`, auth("token-a", {
      method: "PATCH",
      body: JSON.stringify({ mediaId: image.body.id }),
    }), displayId);
    const shown = await call(playerState, "http://localhost/api/player/state?v=", { headers: { "X-Display-Token": token } });
    const version = shown.body.version as number;
    const unchanged = await call(playerState, `http://localhost/api/player/state?v=${version}`, { headers: { "X-Display-Token": token } });
    expect(unchanged.body.unchanged).toBe(true);
    const refreshed = await call(playerState, `http://localhost/api/player/state?v=${version}&refresh=1`, { headers: { "X-Display-Token": token } });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.unchanged).toBeUndefined();
    expect(refreshed.body.version).toBe(version);
    expect(refreshed.body.mediaId).toBe(image.body.id);
    expect(String(refreshed.body.url)).toContain("signed.test");
    expect(refreshed.body.playlist).toBeUndefined();
    // Same fields as a normal full answer for a single image.
    expect(Object.keys(refreshed.body).sort()).toEqual(Object.keys(shown.body).sort());
  });
});

describe("#7 promo expired flag uses the account's location time zone", () => {
  async function expiredFor(endsOn: string) {
    const res = await call(listPromos, "http://localhost/api/promos", auth("token-a"));
    expect(res.status).toBe(200);
    return (res.body.promos as { endsOn: string; expired: boolean }[]).find((p) => p.endsOn === endsOn)?.expired;
  }

  it("a promo ending today locally is not expired in the evening, when UTC is already tomorrow", async () => {
    await call(me, "http://localhost/api/me", auth("token-a"));
    const accountId = store.locations[0].account_id as string;
    store.locations[0].timezone = "America/Los_Angeles";
    store.promos.push({
      id: crypto.randomUUID(), account_id: accountId, name: "Taco Tuesday", template: "happy", content: null,
      media_id: null, playlist_id: null, starts_on: null, ends_on: "2026-12-14", menu_id: null, placement: "none",
      combo_playlist_id: null, created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z",
    });
    // 2026-12-15 03:00 UTC = 2026-12-14 19:00 in Los Angeles.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T03:00:00.000Z"));
    expect(await expiredFor("2026-12-14")).toBe(false);
    // Next local day: expired.
    vi.setSystemTime(new Date("2026-12-15T09:00:00.000Z"));
    expect(await expiredFor("2026-12-14")).toBe(true);
  });

  it("keeps UTC when the account's location is UTC", async () => {
    await call(me, "http://localhost/api/me", auth("token-a"));
    const accountId = store.locations[0].account_id as string;
    store.promos.push({
      id: crypto.randomUUID(), account_id: accountId, name: "Taco Tuesday", template: "happy", content: null,
      media_id: null, playlist_id: null, starts_on: null, ends_on: "2026-12-14", menu_id: null, placement: "none",
      combo_playlist_id: null, created_at: "2026-12-01T00:00:00.000Z", updated_at: "2026-12-01T00:00:00.000Z",
    });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T03:00:00.000Z"));
    expect(await expiredFor("2026-12-14")).toBe(true);
  });
});
