/**
 * PAN-40: which canvas a board is drawn on. Client-safe (no server imports).
 *
 * A template board (doc.design) whose ticker is in use (on, with a message) is drawn on the shape of the area the
 * TV leaves above the ticker band (lib/board-orientation.ts TICKER canvases), so it fills the screen edge to edge and
 * the band never covers anything. Every other board (no ticker, ticker off, original layouts, classic boards) keeps
 * the canvas it always had, pixel for pixel.
 */
import { boardCanvas, orientationOf, type BoardOrientation } from "@/lib/board-orientation";

type CanvasDoc = { design?: string; orientation?: unknown; ticker?: { enabled?: boolean; message?: string } | null };

/** True when this board is drawn on the ticker canvas. */
export function usesTickerCanvas(doc: CanvasDoc | null | undefined): boolean {
  return Boolean(doc && doc.design && doc.ticker && doc.ticker.enabled === true && typeof doc.ticker.message === "string" && doc.ticker.message.trim() !== "");
}

/** The canvas this board is drawn on: 1920×1080 / 1080×1920, or the wider ticker canvas of the same orientation. */
export function docCanvas(doc: CanvasDoc | null | undefined): { width: number; height: number } {
  return boardCanvas(orientationOf(doc ?? null), usesTickerCanvas(doc));
}

/** The board's canvas for a given orientation and ticker state, without a document. */
export function canvasFor(orientation: BoardOrientation, tickerCanvas: boolean) {
  return boardCanvas(orientation, tickerCanvas);
}

/**
 * The same board as it was actually drawn: `wide` says which canvas the published image has (from its pixel size).
 * Used for the video zone of a board whose working copy has moved on from what is on the screens.
 */
export function drawnAs<T extends CanvasDoc>(doc: T, wide: boolean): T {
  if (usesTickerCanvas(doc) === wide) return doc;
  if (!wide) {
    const { ticker: _ticker, ...rest } = doc as T & { ticker?: unknown };
    return rest as T;
  }
  return { ...doc, ticker: { enabled: true, message: "·" } };
}
