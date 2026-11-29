#!/usr/bin/env node
/**
 * Submit pekkotv.com sitemap URLs to IndexNow (https://www.indexnow.org).
 *
 * Safety: this script is not called from `next build`, package start, or Vercel
 * install/build hooks. It only pings when invoked with --live, and it refuses if
 * VERCEL_ENV is set to anything other than "production".
 *
 * Usage: node scripts/indexnow-ping.mjs --live
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KEY = "524af8c0def6bd0e19404db5ba60467c";
const HOST = "pekkotv.com";
const ORIGIN = `https://${HOST}`;
const ENDPOINT = "https://api.indexnow.org/indexnow";

const live = process.argv.includes("--live");
if (!live) {
  console.error("Refusing to ping IndexNow. Pass --live to submit production URLs.");
  process.exit(1);
}

const vercelEnv = (process.env.VERCEL_ENV ?? "").trim();
if (vercelEnv && vercelEnv !== "production") {
  console.error(`Refusing to ping IndexNow from Vercel env "${vercelEnv}". Production only.`);
  process.exit(1);
}

const keyFile = join(dirname(fileURLToPath(import.meta.url)), "..", "public", `${KEY}.txt`);
const stored = readFileSync(keyFile, "utf8").trim();
if (stored !== KEY) {
  console.error("IndexNow key file does not match the script key.");
  process.exit(1);
}

const sitemapRes = await fetch(`${ORIGIN}/sitemap.xml`);
if (!sitemapRes.ok) {
  console.error(`Could not fetch sitemap: ${sitemapRes.status}`);
  process.exit(1);
}
const sitemap = await sitemapRes.text();
const urls = [...sitemap.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/g)].map((m) => m[1].trim());
if (urls.length === 0) {
  console.error("Sitemap contained no URLs.");
  process.exit(1);
}

const payload = {
  host: HOST,
  key: KEY,
  keyLocation: `${ORIGIN}/${KEY}.txt`,
  urlList: urls,
};

const res = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify(payload),
});
const text = await res.text();
console.log(JSON.stringify({ status: res.status, urls: urls.length, body: text.slice(0, 500) }, null, 2));
// IndexNow returns 200 or 202 on success.
if (res.status !== 200 && res.status !== 202) process.exit(1);
