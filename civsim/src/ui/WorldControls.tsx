import { useState } from 'react';
import type { SimController } from '../app/SimController';

const SIZES = [80, 96, 112, 128, 144, 160];
export const PRESETS = [
  { label: 'Small', size: 80, pop: 40, hint: 'A village' },
  { label: 'Medium', size: 96, pop: 80, hint: 'A small town' },
  { label: 'Large', size: 128, pop: 180, hint: 'A busy town' },
  { label: 'Huge', size: 160, pop: 350, hint: 'A city: needs a decent computer' },
];

export function WorldControls({ ctl, onDone }: { ctl: SimController; onDone?: () => void }) {
  const cfg = ctl.sim.state.config;
  const [seed, setSeed] = useState(cfg.seed);
  const [pop, setPop] = useState(cfg.population);
  const [size, setSize] = useState(cfg.size);
  const v = ctl.sim.validation;
  const go = () => {
    ctl.newWorld({ seed, population: pop, size });
    ctl.showToast(`Built ${seed}: ${size}×${size} with ${pop} residents`);
    onDone?.();
    try {
      const u = new URL(location.href);
      u.searchParams.set('seed', seed); u.searchParams.set('pop', String(pop)); u.searchParams.set('size', String(size));
      history.replaceState(null, '', u);
    } catch { /* sandboxed hosts may forbid URL changes */ }
  };
  const heavy = pop > 250 || size > 128;
  return (
    <div className="world">
      <div className="presets">
        {PRESETS.map((p) => (
          <button key={p.label} className={p.size === size && p.pop === pop ? 'active' : ''} title={p.hint} onClick={() => { setSize(p.size); setPop(p.pop); }}>
            <b>{p.label}</b><span className="small">{p.pop} people</span>
          </button>
        ))}
      </div>
      <div className="world-body">
        <label>Residents <span className="val">{pop}</span>
          <input type="range" min={10} max={400} step={10} value={pop} onChange={(e) => setPop(Number(e.target.value))} />
        </label>
        <label>Map size
          <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
            {SIZES.map((s) => <option key={s} value={s}>{s} × {s} tiles</option>)}
          </select>
        </label>
        <label>Seed <span className="muted small">(same seed = same town)</span>
          <div className="row">
            <input value={seed} onChange={(e) => setSeed(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
            <button title="Random seed" onClick={() => setSeed(Math.random().toString(36).slice(2, 8))}>🎲</button>
          </div>
        </label>
        {heavy && <div className="warn small">Big towns look great but need a decent computer. If it gets slow, try a smaller size.</div>}
        <button className="primary" onClick={go}>🏗 Build this town</button>
      </div>
      <div className={`validity ${v.ok ? 'ok' : 'bad'}`} title={v.errors.join('\n')}>
        Current town: {cfg.size}×{cfg.size}, {ctl.sim.state.residents.length} residents, {v.stats.buildings} buildings {v.ok ? '✓' : `⚠ ${v.errors.length} issues`}
      </div>
    </div>
  );
}
