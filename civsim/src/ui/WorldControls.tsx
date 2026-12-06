import { useState } from 'react';
import type { SimController } from '../app/SimController';

export function WorldControls({ ctl, onDone }: { ctl: SimController; onDone?: () => void }) {
  const cfg = ctl.sim.state.config;
  const [seed, setSeed] = useState(cfg.seed);
  const [pop, setPop] = useState(cfg.population);
  const [size, setSize] = useState(cfg.size);
  const [open, setOpen] = useState(false);
  const v = ctl.sim.validation;
  const go = (s = seed) => {
    ctl.newWorld({ seed: s, population: pop, size });
    onDone?.();
    try {
      const u = new URL(location.href);
      u.searchParams.set('seed', s); u.searchParams.set('pop', String(pop)); u.searchParams.set('size', String(size));
      history.replaceState(null, '', u);
    } catch { /* sandboxed hosts may forbid URL changes */ }
  };
  return (
    <div className="world">
      <button className="section-toggle" onClick={() => setOpen(!open)}>🌍 Build a custom town {open ? '▾' : '▸'}</button>
      {open && (
        <div className="world-body">
          <label>Seed
            <div className="row">
              <input value={seed} onChange={(e) => setSeed(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
              <button title="Random seed" onClick={() => { const s = Math.random().toString(36).slice(2, 8); setSeed(s); go(s); }}>🎲</button>
            </div>
          </label>
          <label>Population <span className="val">{pop}</span>
            <input type="range" min={10} max={250} step={10} value={pop} onChange={(e) => setPop(Number(e.target.value))} />
          </label>
          <label>Map size
            <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
              {[80, 96, 112, 128].map((s) => <option key={s} value={s}>{s} × {s}</option>)}
            </select>
          </label>
          <button className="primary" onClick={() => go()}>Generate town</button>
        </div>
      )}
      <div className={`validity ${v.ok ? 'ok' : 'bad'}`} title={v.errors.join('\n')}>
        {v.ok ? '✓' : '⚠'} {v.stats.buildings} buildings · {v.stats.props} props · {v.ok ? 'all doors reachable' : `${v.errors.length} issues`}
      </div>
    </div>
  );
}
