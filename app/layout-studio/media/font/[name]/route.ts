import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { FONT_FILES } from "@/lib/board-fonts";
import { layoutStudioEnabled, layoutStudioPreviewOpen } from "@/lib/layout-studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FILES = FONT_FILES;
// Board fonts never change in place (a new face gets a new name), so browsers and the CDN may keep them.
const CACHE = "public, max-age=31536000, immutable";

export async function GET(_req: Request, context: { params: Promise<{ name: string }> }) {
  if (!layoutStudioPreviewOpen() && !layoutStudioEnabled()) return new NextResponse("Not found", { status: 404 });
  const { name } = await context.params;
  // "<face>.woff2": the Latin-subset browser font (assets/fonts/web). "<face>": the original TTF.
  const woff2 = name.endsWith(".woff2");
  const face = woff2 ? name.slice(0, -".woff2".length) : name;
  const file = Object.hasOwn(FILES, face) ? FILES[face] : undefined;
  if (!file) return new NextResponse("Not found", { status: 404 });
  const path = woff2
    ? join(process.cwd(), "assets", "fonts", "web", file.replace(/\.ttf$/, ".woff2"))
    : join(process.cwd(), "assets", "fonts", file);
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
  return new NextResponse(new Uint8Array(bytes), {
    headers: { "content-type": woff2 ? "font/woff2" : "font/ttf", "cache-control": CACHE },
  });
}
