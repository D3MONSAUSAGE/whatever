/**
 * Save slots in localStorage. Saves are gzip-compressed with CompressionStream
 * where the browser supports it (a town compresses roughly 10–20×). If storage
 * is unavailable (some sandboxed embeds), slots fall back to memory for the
 * session, and export/import to a file still works.
 */

export interface SaveMeta {
  slot: string;
  name: string;
  savedAt: number;
  seed: string;
  clock: string;
  alive: number;
  zombies: number;
  dead: number;
  bytes: number;
}

const PREFIX = 'civsim.save.';
const memory = new Map<string, string>();
let persistent = true;
try { const k = '__civsim_probe'; localStorage.setItem(k, '1'); localStorage.removeItem(k); } catch { persistent = false; }

export const storageIsPersistent = () => persistent;

function getItem(k: string): string | null {
  if (persistent) { try { return localStorage.getItem(k); } catch { /* fall through */ } }
  return memory.get(k) ?? null;
}
function setItem(k: string, v: string) {
  if (persistent) {
    try { localStorage.setItem(k, v); return; } catch (e) {
      if (e instanceof DOMException && /quota/i.test(e.name + e.message)) throw new Error('Browser storage is full — delete a save or export to a file.');
      persistent = false;
    }
  }
  memory.set(k, v);
}
function removeItem(k: string) {
  if (persistent) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
  memory.delete(k);
}

// ------------------------------------------------------------ compression

async function gzip(text: string): Promise<string> {
  if (typeof CompressionStream === 'undefined') return 'raw:' + text;
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return 'gz:' + btoa(bin);
}

async function gunzip(data: string): Promise<string> {
  if (data.startsWith('raw:')) return data.slice(4);
  if (!data.startsWith('gz:')) return data;
  const bin = atob(data.slice(3));
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}

// ------------------------------------------------------------ slots

export function listSaves(): SaveMeta[] {
  const out: SaveMeta[] = [];
  const keys = persistent ? Object.keys(localStorage) : [...memory.keys()];
  for (const k of keys) {
    if (!k.startsWith(PREFIX) || !k.endsWith('.meta')) continue;
    try { out.push(JSON.parse(getItem(k)!)); } catch { /* skip corrupt */ }
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

export async function writeSave(meta: Omit<SaveMeta, 'bytes' | 'savedAt'>, json: string): Promise<SaveMeta> {
  const data = await gzip(json);
  const full: SaveMeta = { ...meta, savedAt: Date.now(), bytes: data.length };
  setItem(PREFIX + meta.slot + '.data', data);
  setItem(PREFIX + meta.slot + '.meta', JSON.stringify(full));
  return full;
}

export async function readSave(slot: string): Promise<string | null> {
  const data = getItem(PREFIX + slot + '.data');
  return data ? await gunzip(data) : null;
}

export function deleteSave(slot: string) {
  removeItem(PREFIX + slot + '.data');
  removeItem(PREFIX + slot + '.meta');
}

// ------------------------------------------------------------ files

export function downloadFile(name: string, json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function readFile(file: File): Promise<string> {
  const text = await file.text();
  return text.startsWith('gz:') || text.startsWith('raw:') ? gunzip(text) : text;
}
