import { useEffect, useMemo, useRef, useState } from 'react';
import { SimController, SPEEDS } from '../app/SimController';
import { formatClock, hourOfDay } from '../sim/core/clock';
import { useController } from './useController';
import { ResidentInspector } from './ResidentInspector';
import { BuildingInspector } from './BuildingInspector';
import { OutbreakPanel } from './OutbreakPanel';

const DEFAULT = { seed: 'harbor-1', population: 60, size: 96 };

export function App() {
  const ctl = useMemo(() => {
    const url = new URLSearchParams(location.search);
    return new SimController({
      seed: url.get('seed') ?? DEFAULT.seed,
      population: Number(url.get('pop') ?? DEFAULT.population),
      size: Number(url.get('size') ?? DEFAULT.size),
    });
  }, []);
  useController(ctl);
  const host = useRef<HTMLDivElement>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  const [showHelp, setShowHelp] = useState(true);
  const [showLab, setShowLab] = useState(false);

  useEffect(() => {
    ctl.attach(host.current!);
    (window as unknown as { civsim: SimController }).civsim = ctl; // dev console access
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'Space') { e.preventDefault(); ctl.togglePause(); }
      if (e.key === 'Escape') { if (ctl.tool !== 'select') ctl.setTool('select'); else ctl.select(null); }
      if (e.key.toLowerCase() === 'o') setShowLab((v) => !v);
      if (e.key.toLowerCase() === 'm') { ctl.audio.setMuted(!ctl.audio.muted); ctl.notify(); }
      if (e.key.toLowerCase() === 'c') ctl.setFollow(!ctl.follow);
      const n = Number(e.key);
      if (n >= 1 && n <= SPEEDS.length) ctl.setSpeed(SPEEDS[n - 1]);
    };
    window.addEventListener('keydown', onKey);
    const unlock = () => { ctl.audio.start(); ctl.notify(); };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); ctl.detach(); };
  }, [ctl]);

  const st = ctl.sim.state;
  const hour = hourOfDay(st.tick);
  const outside = st.residents.filter((r) => r.state !== 'inside').length;
  const sel = ctl.selection;
  let sick = 0, dead = 0;
  for (const r of st.residents) { if (r.condition === 'dead' || r.condition === 'zombie') { if (r.condition === 'dead') dead++; } else if (r.infection) sick++; }
  const zombies = st.zombies.length;
  const activeP = ctl.activePathogen !== null ? st.pathogens[ctl.activePathogen] : undefined;

  return (
    <div className="app">
      <div
        className={`viewport ${ctl.tool !== 'select' ? 'tool' : ''}`}
        ref={host}
        onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={(e) => {
          const d = down.current;
          if (d && e.button === 0 && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) ctl.click(e.clientX, e.clientY);
          down.current = null;
        }}
        onDoubleClick={(e) => ctl.click(e.clientX, e.clientY, true)}
        onContextMenu={(e) => e.preventDefault()}
      />

      <header className="panel topbar">
        <div className="brand">
          <span className="logo">▦</span>
          <div>
            <div className="title">CivSim</div>
            <div className="subtitle">{st.config.seed}</div>
          </div>
        </div>
        <div className="clock">
          <span className="sky-icon">{hour >= 6 && hour < 19 ? '☀' : '☾'}</span>
          {formatClock(st.tick)}
        </div>
        <div className="speeds">
          <button className={ctl.paused ? 'active' : ''} onClick={() => ctl.togglePause()} title="Pause (Space)">{ctl.paused ? '▶' : '❚❚'}</button>
          {SPEEDS.map((s, i) => (
            <button key={s} className={!ctl.paused && ctl.speed === s ? 'active' : ''} onClick={() => ctl.setSpeed(s)} title={`Speed ${s}× (${i + 1})`}>{s}×</button>
          ))}
        </div>
        <div className="counts">
          <span title="Residents">👥 {st.residents.length}</span>
          <span title="Outdoors">🚶 {outside}</span>
          <span title="Indoors">🏠 {st.residents.length - outside}</span>
          {st.pathogens.length > 0 && <>
            <span title="Infected" className="c-sick">🦠 {sick}</span>
            <span title="Zombies" className="c-zombie">🧟 {zombies}</span>
            <span title="Dead" className="c-dead">💀 {dead}</span>
          </>}
        </div>
        <SoundControl ctl={ctl} />
        <button className={`lab-toggle ${showLab ? 'active' : ''}`} onClick={() => setShowLab(!showLab)} title="Outbreak Lab (O)">☣ Outbreak</button>
      </header>

      <WorldPanel ctl={ctl} />

      {showLab && <OutbreakPanel ctl={ctl} onClose={() => { setShowLab(false); ctl.setTool('select'); }} />}
      {ctl.tool !== 'select' && (
        <div className="panel tool-banner">
          {ctl.tool === 'infect' ? `🎯 Click a person to infect them with ${activeP?.name ?? 'the disease'}` : `🧟 Click the ground to drop a zombie (${activeP?.name ?? ''})`}
          <button onClick={() => ctl.setTool('select')}>Done (Esc)</button>
        </div>
      )}

      {sel?.kind === 'resident' && <ResidentInspector ctl={ctl} id={sel.id} />}
      {sel?.kind === 'building' && <BuildingInspector ctl={ctl} id={sel.id} />}

      <EventLog ctl={ctl} />

      <div className="panel perf">
        {ctl.perf.fps} fps · {ctl.perf.tickMs.toFixed(2)} ms/tick · {ctl.perf.drawCalls} draws · {(ctl.perf.triangles / 1000).toFixed(0)}k tris
      </div>

      {showHelp && (
        <div className="panel help">
          <button className="close" onClick={() => setShowHelp(false)}>×</button>
          <b>Controls</b>
          <div>Left-drag rotate · Right-drag pan · Wheel zoom</div>
          <div>WASD / arrows pan · Q/E rotate · Z/X zoom</div>
          <div>Click a person or building to inspect · Double-click to follow</div>
          <div>Space pause · 1–6 speed · C follow · Esc deselect · O outbreak lab · M mute</div>
        </div>
      )}
    </div>
  );
}

function WorldPanel({ ctl }: { ctl: SimController }) {
  const cfg = ctl.sim.state.config;
  const [seed, setSeed] = useState(cfg.seed);
  const [pop, setPop] = useState(cfg.population);
  const [size, setSize] = useState(cfg.size);
  const [open, setOpen] = useState(false);
  const v = ctl.sim.validation;
  const go = (s = seed) => {
    ctl.newWorld({ seed: s, population: pop, size });
    try {
      const u = new URL(location.href);
      u.searchParams.set('seed', s); u.searchParams.set('pop', String(pop)); u.searchParams.set('size', String(size));
      history.replaceState(null, '', u);
    } catch { /* sandboxed hosts may forbid URL changes */ }
  };
  return (
    <div className="panel world">
      <button className="section-toggle" onClick={() => setOpen(!open)}>🌍 World {open ? '▾' : '▸'}</button>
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

function EventLog({ ctl }: { ctl: SimController }) {
  const ev = ctl.sim.state.events.slice(-7).reverse();
  return (
    <div className="panel log">
      {ev.map((e, i) => (
        <div key={`${e.tick}-${i}`} className={`log-row k-${e.kind}`} onClick={() => e.actors[0] !== undefined && ctl.select({ kind: 'resident', id: e.actors[0] })}>
          <span className="log-time">{formatClock(e.tick).split('· ')[1]}</span> {e.text}
        </div>
      ))}
    </div>
  );
}

function SoundControl({ ctl }: { ctl: SimController }) {
  const a = ctl.audio;
  const icon = !a.started ? '🔈' : a.muted || a.volume === 0 ? '🔇' : a.volume < 0.4 ? '🔉' : '🔊';
  return (
    <div className="sound" title={a.started ? 'Sound (M to mute)' : 'Click anywhere to enable sound'}>
      <button onClick={() => { a.start(); if (a.started && a.ctx?.state === 'running') a.setMuted(!a.muted); ctl.notify(); }}>{icon}</button>
      <input type="range" min={0} max={1} step={0.05} value={a.muted ? 0 : a.volume}
        onChange={(e) => { a.setVolume(Number(e.target.value)); a.setMuted(false); ctl.notify(); }} />
    </div>
  );
}
