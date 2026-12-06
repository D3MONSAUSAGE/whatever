import type { PathogenTraits, PresetId } from '../core/types';

export interface Preset { id: PresetId; name: string; color: number; blurb: string; traits: PathogenTraits }

/** Fictional, game-oriented disease presets. */
export const PRESETS: Record<PresetId, Preset> = {
  zombie: {
    id: 'zombie', name: 'Zombie Virus', color: 0x6fbf4a, blurb: 'Spreads by bites. The bitten fall ill quickly and rise again as slow, relentless zombies.',
    traits: { spread: 'bite', infectiousness: 0.6, incubationHours: 2, illnessHours: 1, severity: 0.4, lethality: 0.9, visibility: 0.85, zombify: true, zombieSpeed: 0.55, zombieSense: 7, aggression: 0.4, mutation: 0.1 },
  },
  rage: {
    id: 'rage', name: 'Rage Virus', color: 0xe63946, blurb: 'Turns victims within minutes into fast, aggressive zombies with keen senses.',
    traits: { spread: 'bite', infectiousness: 0.8, incubationHours: 0.25, illnessHours: 0.25, severity: 0.8, lethality: 1, visibility: 1, zombify: true, zombieSpeed: 1.3, zombieSense: 11, aggression: 0.85, mutation: 0.05 },
  },
  flu: {
    id: 'flu', name: 'Swift Flu', color: 0xf4c430, blurb: 'Airborne and very catchy, rarely deadly. Spreads fastest where people gather.',
    traits: { spread: 'airborne', infectiousness: 0.55, incubationHours: 12, illnessHours: 40, severity: 0.25, lethality: 0.04, visibility: 0.45, zombify: false, zombieSpeed: 0.6, zombieSense: 8, aggression: 0.5, mutation: 0.3 },
  },
  plague: {
    id: 'plague', name: 'Grey Plague', color: 0x9b72cf, blurb: 'Spreads by close contact, slow to show and often deadly. Frightening to witness.',
    traits: { spread: 'contact', infectiousness: 0.4, incubationHours: 30, illnessHours: 60, severity: 0.55, lethality: 0.45, visibility: 0.9, zombify: false, zombieSpeed: 0.6, zombieSense: 8, aggression: 0.5, mutation: 0.2 },
  },
  custom: {
    id: 'custom', name: 'Custom Strain', color: 0x3fb7c9, blurb: 'Start from a mild bug and design your own.',
    traits: { spread: 'contact', infectiousness: 0.4, incubationHours: 8, illnessHours: 24, severity: 0.3, lethality: 0.1, visibility: 0.5, zombify: false, zombieSpeed: 0.7, zombieSense: 8, aggression: 0.5, mutation: 0.15 },
  },
};

/** Slider definitions shared by the UI and the mutation system (single source of truth for ranges). */
export const TRAIT_RANGES: Record<Exclude<keyof PathogenTraits, 'spread' | 'zombify'>, { min: number; max: number; step: number; label: string; unit?: string }> = {
  infectiousness: { min: 0, max: 1, step: 0.01, label: 'Infectiousness' },
  incubationHours: { min: 0.25, max: 48, step: 0.25, label: 'Incubation', unit: 'h' },
  illnessHours: { min: 0.25, max: 96, step: 0.25, label: 'Illness length', unit: 'h' },
  severity: { min: 0, max: 1, step: 0.01, label: 'Severity' },
  lethality: { min: 0, max: 1, step: 0.01, label: 'Lethality' },
  visibility: { min: 0, max: 1, step: 0.01, label: 'Visible symptoms' },
  zombieSpeed: { min: 0.3, max: 1.6, step: 0.05, label: 'Zombie speed', unit: '×' },
  zombieSense: { min: 3, max: 16, step: 1, label: 'Zombie senses', unit: ' tiles' },
  aggression: { min: 0, max: 1, step: 0.01, label: 'Aggression' },
  mutation: { min: 0, max: 1, step: 0.01, label: 'Mutation rate' },
};

export function clampTraits(t: PathogenTraits): PathogenTraits {
  const out = { ...t };
  for (const [k, r] of Object.entries(TRAIT_RANGES) as [keyof typeof TRAIT_RANGES, { min: number; max: number }][]) {
    out[k] = Math.min(r.max, Math.max(r.min, Number(out[k])));
  }
  if (out.spread !== 'contact' && out.spread !== 'airborne' && out.spread !== 'bite') out.spread = 'contact';
  out.zombify = !!out.zombify;
  return out;
}
