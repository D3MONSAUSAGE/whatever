import { useSyncExternalStore } from 'react';
import type { SimController } from '../app/SimController';

/** Re-render when the controller publishes a new snapshot version (≈5 Hz). */
export function useController(c: SimController): number {
  return useSyncExternalStore(c.subscribe, c.getVersion);
}
