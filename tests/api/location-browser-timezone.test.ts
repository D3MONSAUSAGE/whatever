import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { setTestDb } from "@/lib/server/supabase";
import { GET as me } from "@/app/api/me/route";
import { GET as listLocations, POST as createLocation } from "@/app/api/locations/route";
import { createFakeDb } from "./fake-db";


beforeEach(async () => {
  const fake = createFakeDb();
  setTestDb(fake.client);
  fake.addUser("token-a", "11111111-1111-4111-8111-111111111111", "cafe@example.com");
  await me(new Request("http://localhost/api/me", { headers: { Authorization: "Bearer token-a" } }));
});

afterAll(() => setTestDb(null));

async function create(body: Record<string, unknown>) {
  const res = await createLocation(new Request("http://localhost/api/locations", {
    method: "POST",
    headers: { Authorization: "Bearer token-a", "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function zoneOf(id: string) {
  const res = await listLocations(new Request("http://localhost/api/locations", { headers: { Authorization: "Bearer token-a" } }));
  const list = (await res.json()) as { id: string; timezone: string }[];
  return list.find((row) => row.id === id)?.timezone;
}


describe("POST /api/locations timezone default", () => {
  it("uses the browser's IANA zone when no timezone is sent", async () => {
    const made = await create({ name: "NY shop", browserTimeZone: "America/New_York" });
    expect(made.status).toBe(201);
    expect(await zoneOf(made.body.id)).toBe("America/New_York");
  });

  it("uses the browser's zone when timezone is sent empty", async () => {
    const made = await create({ name: "Chicago shop", timezone: "", browserTimeZone: "America/Chicago" });
    expect(made.status).toBe(201);
    expect(await zoneOf(made.body.id)).toBe("America/Chicago");
  });

  it("falls back to UTC when neither is sent, or the browser zone isn't valid", async () => {
    const none = await create({ name: "Plain" });
    expect(await zoneOf(none.body.id)).toBe("UTC");
    const bad = await create({ name: "Bad hint", browserTimeZone: "Not/AZone" });
    expect(bad.status).toBe(201);
    expect(await zoneOf(bad.body.id)).toBe("UTC");
  });

  it("an explicit timezone still wins over the browser zone", async () => {
    const made = await create({ name: "LA shop", timezone: "America/Los_Angeles", browserTimeZone: "America/New_York" });
    expect(await zoneOf(made.body.id)).toBe("America/Los_Angeles");
    const invalid = await create({ name: "Nope", timezone: "Not/AZone", browserTimeZone: "America/New_York" });
    expect(invalid.status).toBe(400);
  });
});

describe("browser player video start cap", () => {
  it("gives videos up to 15 s, keeping the old lower bounds", () => {
    const html = readFileSync("public/player.html", "utf8");
    const src = /function failCap\(item\) \{[\s\S]*?\n\s{2}\}/.exec(html)![0];
    const failCap = new Function(`${src}; return failCap;`)() as (item: unknown) => number;
    expect(failCap({ durationMs: 30000 })).toBe(15000);
    expect(failCap({ durationMs: 15000 })).toBe(15000);
    expect(failCap({ durationMs: 8000 })).toBe(8000);
    expect(failCap({ durationMs: 2000 })).toBe(2000);
    expect(failCap({ durationMs: 1000 })).toBe(4000);
    expect(failCap({})).toBe(4000);
  });
});
