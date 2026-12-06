import * as THREE from 'three';
import type { Building, SimState } from '../sim/core/types';
import { FLOOR_H } from './palette';
import { STATUS_COLORS, statusOf } from './residents';
import { TICKS_PER_HOUR } from '../sim/core/constants';

const css = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const BREACH_SHOW_HOURS = 24;

/** Roughly the top of a building, so labels sit just above the roof. */
export function roofY(b: Building): number {
  const pitched = b.kind === 'house';
  return 0.1 + b.floors * FLOOR_H + (pitched ? 1.1 : 0.45) + 0.35;
}

/**
 * Infection-view building labels: an HTML overlay projected from 3D. Each label
 * shows who is inside (by health status), zombies at the door and recent
 * break-ins. Labels only appear on buildings with something to report.
 */
export class BuildingLabels {
  private root: HTMLDivElement;
  private els = new Map<number, HTMLDivElement>();
  private html = new Map<number, string>();
  private v = new THREE.Vector3();
  private contentTimer = 0;
  private visible = false;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'bld-labels';
    container.appendChild(this.root);
  }

  reset() {
    this.root.replaceChildren();
    this.els.clear(); this.html.clear();
  }

  setVisible(on: boolean) {
    if (on === this.visible) return;
    this.visible = on;
    this.root.style.display = on ? '' : 'none';
    this.contentTimer = 0;
  }

  update(state: SimState, camera: THREE.Camera, width: number, height: number, dt: number) {
    if (!this.visible) return;
    const W = state.world.width, H = state.world.height;
    this.contentTimer -= dt;
    if (this.contentTimer <= 0) { this.contentTimer = 0.25; this.refreshContent(state); }
    for (const b of state.world.buildings) {
      const el = this.els.get(b.id);
      if (!el || !this.html.get(b.id)) continue;
      this.v.set(b.x + b.w / 2 - W / 2, roofY(b), b.z + b.d / 2 - H / 2).project(camera);
      if (this.v.z > 1 || Math.abs(this.v.x) > 1.1 || Math.abs(this.v.y) > 1.1) { el.style.display = 'none'; continue; }
      el.style.display = '';
      const sx = (this.v.x + 1) / 2 * width, sy = (1 - this.v.y) / 2 * height;
      el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -100%)`;
      el.style.zIndex = String(Math.round((1 - this.v.z) * 100000));
    }
  }

  private refreshContent(state: SimState) {
    const counts = { healthy: 0, infected: 0, zombie: 0, recovered: 0, dead: 0 };
    const siege = new Map<number, number>();
    for (const z of state.zombies) if (z.siegeId !== null) siege.set(z.siegeId, (siege.get(z.siegeId) ?? 0) + 1);
    for (const b of state.world.buildings) {
      counts.healthy = counts.infected = counts.zombie = counts.recovered = counts.dead = 0;
      for (const id of b.occupants) { const r = state.residents[id]; if (r) counts[statusOf(r)]++; }
      const sieging = siege.get(b.id) ?? 0;
      const br = state.breaches?.[b.id];
      const hoursAgo = br ? (state.tick - br.tick) / TICKS_PER_HOUR : Infinity;
      const breached = hoursAgo < BREACH_SHOW_HOURS;
      const people = counts.healthy + counts.infected + counts.recovered + counts.dead;

      let html = '';
      if (people || sieging || breached) {
        const chip = (n: number, color: number, title: string) => n ? `<span class="bl-n" title="${title}" style="--c:${css(color)}"><i></i>${n}</span>` : '';
        const row = chip(counts.healthy, STATUS_COLORS.healthy, 'Healthy')
          + chip(counts.infected, STATUS_COLORS.infected, 'Infected')
          + chip(counts.recovered, STATUS_COLORS.recovered, 'Recovered')
          + chip(counts.dead, STATUS_COLORS.dead, 'Dead');
        const empty = !people ? '<span class="bl-empty">empty</span>' : '';
        const z = sieging ? `<div class="bl-siege">🧟 ${sieging} at the door</div>` : '';
        const ago = hoursAgo < 1 ? 'just now' : `${Math.floor(hoursAgo)}h ago`;
        const brk = breached ? `<div class="bl-breach ${hoursAgo < 1 ? 'fresh' : ''}">💥 Broken in · ${ago}${br!.count > 1 ? ` (×${br!.count})` : ''}</div>` : '';
        const danger = counts.infected > 0 || sieging > 0 || breached;
        html = `<div class="bl-box ${danger ? 'danger' : ''}"><div class="bl-row">${row}${empty}</div>${z}${brk}</div>`;
      }
      if (html === (this.html.get(b.id) ?? '')) continue;
      this.html.set(b.id, html);
      let el = this.els.get(b.id);
      if (!html) { if (el) el.style.display = 'none'; continue; }
      if (!el) {
        el = document.createElement('div');
        el.className = 'bld-label';
        this.root.appendChild(el);
        this.els.set(b.id, el);
      }
      el.innerHTML = html;
    }
  }

  dispose() { this.root.remove(); }
}
