import { useState } from 'react';
import type { SimController } from '../app/SimController';
import type { Command } from '../sim/engine';
import type { HistoryPoint, Pathogen, PathogenTraits, PresetId, SpreadMode } from '../sim/core/types';
import { PRESETS, TRAIT_RANGES } from '../sim/outbreak/pathogens';
import type { WeatherKind } from '../sim/core/types';
import { currentWeather, powerOut, WEATHER_ICON, WEATHER_LABEL } from '../sim/events/weather';

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
type NumKey = keyof typeof TRAIT_RANGES;

const SCENARIOS: { label: string; hint: string; run: (ctl: SimController) => void }[] = [
  { label: '🧟 Zombie night', hint: 'Five slow zombies shamble in from the edge of town.', run: (c) => { const id = add(c, 'zombie'); c.dispatch({ type: 'spawnZombies', pathogen: id, count: 5 }); } },
  { label: '🔥 Rage outbreak', hint: 'Two fast, furious zombies appear on the outskirts.', run: (c) => { const id = add(c, 'rage'); c.dispatch({ type: 'spawnZombies', pathogen: id, count: 2 }); } },
  { label: '🤧 Flu season', hint: 'Four people catch a very contagious, mostly harmless flu.', run: (c) => { const id = add(c, 'flu'); c.dispatch({ type: 'infect', pathogen: id, random: 4 }); } },
  { label: '☠ Grey Plague', hint: 'Two carriers of a slow, deadly, frightening plague.', run: (c) => { const id = add(c, 'plague'); c.dispatch({ type: 'infect', pathogen: id, random: 2 }); } },
  { label: '⛈ Night of the dead', hint: 'A storm knocks the power out as zombies close in.', run: (c) => { c.dispatch({ type: 'weather', kind: 'storm', hours: 8 }); c.dispatch({ type: 'power', hours: 8 }); const id = add(c, 'zombie'); c.dispatch({ type: 'spawnZombies', pathogen: id, count: 6 }); } },
  { label: '🌫 Fog of fear', hint: 'Thick fog hides a handful of fast zombies.', run: (c) => { c.dispatch({ type: 'weather', kind: 'fog', hours: 10 }); const id = add(c, 'rage'); c.dispatch({ type: 'spawnZombies', pathogen: id, count: 3 }); } },
  { label: '⚔ Double trouble', hint: 'Flu sweeps the town while zombies arrive.', run: (c) => { const f = add(c, 'flu'); c.dispatch({ type: 'infect', pathogen: f, random: 4 }); const z = add(c, 'zombie'); c.dispatch({ type: 'spawnZombies', pathogen: z, count: 3 }); } },
];

function add(ctl: SimController, preset: PresetId): number {
  ctl.dispatch({ type: 'addPathogen', preset });
  const id = ctl.sim.state.pathogens.length - 1;
  ctl.setActivePathogen(id);
  return id;
}

function statsFor(ctl: SimController, p: Pathogen) {
  let carriers = 0, sick = 0;
  for (const r of ctl.sim.state.residents) if (r.infection?.pathogen === p.id) { carriers++; if (r.infection.stage === 'sick') sick++; }
  const zombies = ctl.sim.state.zombies.filter((z) => z.pathogen === p.id).length;
  return { carriers, sick, zombies };
}

export function OutbreakPanel({ ctl, onClose }: { ctl: SimController; onClose: () => void }) {
  const st = ctl.sim.state;
  const [preset, setPreset] = useState<PresetId>('zombie');
  const pid = ctl.activePathogen !== null && st.pathogens[ctl.activePathogen] ? ctl.activePathogen : st.pathogens.length ? st.pathogens.length - 1 : null;
  const p = pid !== null ? st.pathogens[pid] : null;
  const send = (cmd: Command) => ctl.dispatch(cmd);
  const setTrait = (traits: Partial<PathogenTraits>) => p && send({ type: 'updatePathogen', id: p.id, traits });
  if ((st.game && !st.game.outcome) || (st.td && !st.td.outcome)) {
    return (
      <aside className="panel outbreak">
        <button className="close" onClick={onClose}>×</button>
        <div className="name">☣ Outbreak Lab</div>
        <p className="muted">God powers are switched off during a game. No cheating! Give up the game (or win it) to use the lab again.</p>
      </aside>
    );
  }

  return (
    <aside className="panel outbreak">
      <button className="close" onClick={onClose}>×</button>
      <div className="name">☣ Outbreak Lab</div>
      <div className="muted small">Design a disease, release it, and watch the town respond. Everything here is fictional.</div>

      <h4>Quick scenarios</h4>
      <div className="scenarios">
        {SCENARIOS.map((s) => <button key={s.label} title={s.hint} onClick={() => s.run(ctl)}>{s.label}</button>)}
      </div>

      <WorldEvents ctl={ctl} />

      <h4>Diseases</h4>
      <div className="pathogens">
        {st.pathogens.map((q) => {
          const s = statsFor(ctl, q);
          return (
            <button key={q.id} className={`pchip ${q.id === pid ? 'sel' : ''}`} onClick={() => ctl.setActivePathogen(q.id)}>
              <span className="dot" style={{ background: hex(q.color) }} />{q.name}
              <span className="muted"> · {s.carriers + s.zombies}</span>
            </button>
          );
        })}
      </div>
      <div className="row">
        <select value={preset} onChange={(e) => setPreset(e.target.value as PresetId)}>
          {Object.values(PRESETS).map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
        </select>
        <button className="primary" onClick={() => add(ctl, preset)}>+ Create</button>
      </div>
      <div className="muted small blurb">{PRESETS[preset].blurb}</div>

      {p && <PathogenEditor ctl={ctl} p={p} send={send} setTrait={setTrait} />}

      {st.history.length > 1 && (<><h4>Town health</h4><Chart history={st.history} total={st.residents.length} /></>)}
    </aside>
  );
}

function PathogenEditor({ ctl, p, send, setTrait }: { ctl: SimController; p: Pathogen; send: (c: Command) => void; setTrait: (t: Partial<PathogenTraits>) => void }) {
  const T = p.traits;
  const s = statsFor(ctl, p);
  const tool = ctl.tool;
  const slider = (k: NumKey) => {
    const r = TRAIT_RANGES[k];
    const v = T[k];
    return (
      <label key={k} className="slider">
        <span>{r.label}</span>
        <input type="range" min={r.min} max={r.max} step={r.step} value={v} onChange={(e) => setTrait({ [k]: Number(e.target.value) })} />
        <span className="num">{r.unit ? `${v}${r.unit}` : `${Math.round(v * 100)}%`}</span>
      </label>
    );
  };
  const spread: [SpreadMode, string][] = [['contact', 'Touch'], ['airborne', 'Airborne'], ['bite', 'Bites']];
  return (
    <div className="editor" style={{ borderColor: hex(p.color) }}>
      <input className="pname" value={p.name} onChange={(e) => send({ type: 'updatePathogen', id: p.id, name: e.target.value })} />
      <div className="pstats">
        <span title="Infected now">🦠 {s.carriers}</span>
        <span title="Showing symptoms">🤒 {s.sick}</span>
        {T.zombify && <span title="Zombies">🧟 {s.zombies}</span>}
        <span title="Deaths">💀 {p.stats.deaths}</span>
        <span title="Recovered">💚 {p.stats.recovered}</span>
        <span title="Mutations">🧬 {p.stats.mutations}</span>
      </div>

      <h4>Release</h4>
      <div className="tools">
        <button onClick={() => send({ type: 'infect', pathogen: p.id, random: 1 })}>Infect 1 random</button>
        <button onClick={() => send({ type: 'infect', pathogen: p.id, random: 5 })}>Infect 5</button>
        <button className={tool === 'infect' ? 'active' : ''} onClick={() => { ctl.setActivePathogen(p.id); ctl.setTool(tool === 'infect' ? 'select' : 'infect'); }}>🎯 Click a person</button>
        {T.zombify && <>
          <button className={tool === 'zombie' ? 'active' : ''} onClick={() => { ctl.setActivePathogen(p.id); ctl.setTool(tool === 'zombie' ? 'select' : 'zombie'); }}>🧟 Click to drop zombies</button>
          <button onClick={() => send({ type: 'spawnZombies', pathogen: p.id, count: 5 })}>Horde ×5 at edge</button>
        </>}
        <button className="cure" onClick={() => send({ type: 'cure', pathogen: p.id })}>💉 Release cure</button>
      </div>

      <h4>Transmission</h4>
      <div className="seg">
        {spread.map(([m, label]) => <button key={m} className={T.spread === m ? 'active' : ''} onClick={() => setTrait({ spread: m })}>{label}</button>)}
      </div>
      {slider('infectiousness')}
      <h4>Symptoms</h4>
      {slider('incubationHours')}
      {slider('illnessHours')}
      {slider('severity')}
      {slider('visibility')}
      <h4>Outcome</h4>
      {slider('lethality')}
      <label className="toggle"><input type="checkbox" checked={T.zombify} onChange={(e) => setTrait({ zombify: e.target.checked })} /> Victims rise as zombies</label>
      {T.zombify && <>
        <h4>Zombies</h4>
        {slider('zombieSpeed')}
        {slider('zombieSense')}
        {slider('aggression')}
      </>}
      <h4>Evolution</h4>
      {slider('mutation')}
    </div>
  );
}

function Chart({ history, total }: { history: HistoryPoint[]; total: number }) {
  const W = 300, H = 96;
  const pts = history.slice(-400);
  const n = pts.length;
  const line = (f: (h: HistoryPoint) => number) =>
    pts.map((h, i) => `${((i / Math.max(1, n - 1)) * W).toFixed(1)},${(H - (f(h) / Math.max(1, total)) * H).toFixed(1)}`).join(' ');
  const series: [string, string, (h: HistoryPoint) => number][] = [
    ['Healthy', '#5ad17a', (h) => h.healthy],
    ['Infected', '#f4c84a', (h) => h.infected + h.sick],
    ['Zombies', '#8bd14a', (h) => h.zombies],
    ['Recovered', '#6aa8ff', (h) => h.recovered],
    ['Dead', '#a3a3a3', (h) => h.dead],
  ];
  const last = pts[n - 1];
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {series.map(([k, c, f]) => <polyline key={k} points={line(f)} fill="none" stroke={c} strokeWidth={k === 'Zombies' ? 2.2 : 1.6} vectorEffect="non-scaling-stroke" strokeDasharray={k === 'Zombies' ? '4 2' : undefined} />)}
      </svg>
      <div className="legend">
        {series.map(([k, c, f]) => <span key={k}><i style={{ background: c }} />{k} {f(last)}</span>)}
      </div>
    </div>
  );
}

function WorldEvents({ ctl }: { ctl: SimController }) {
  const st = ctl.sim.state;
  const wx = currentWeather(st);
  const forced = st.weather.override !== null && st.tick < st.weather.until;
  const out = powerOut(st);
  const burning = st.fires.filter((f) => !f.out).length;
  const kinds: WeatherKind[] = ['clear', 'cloudy', 'rain', 'storm', 'fog'];
  return (
    <>
      <h4>World events</h4>
      <div className="seg wx">
        <button className={!forced ? 'active' : ''} title="Follow the forecast" onClick={() => ctl.dispatch({ type: 'weather', kind: 'auto' })}>Auto</button>
        {kinds.map((k) => (
          <button key={k} className={forced && wx === k ? 'active' : ''} title={`${WEATHER_LABEL[k]} for 6 hours`} onClick={() => ctl.dispatch({ type: 'weather', kind: k, hours: 6 })}>{WEATHER_ICON[k]}</button>
        ))}
      </div>
      <div className="muted small">Now: {WEATHER_ICON[wx]} {WEATHER_LABEL[wx]}{forced ? ' (your choice)' : ' (forecast)'}. Rain keeps people in, fog and storms hide zombies.</div>
      <div className="tools" style={{ marginTop: 6 }}>
        {out ? <button onClick={() => ctl.dispatch({ type: 'power', hours: 0 })}>💡 Restore power</button>
             : <button title="Lights out for 6 hours: at night nobody can see the zombies coming" onClick={() => ctl.dispatch({ type: 'power', hours: 6 })}>⚡ Blackout</button>}
        <button onClick={() => ctl.dispatch({ type: 'fire' })}>🔥 Random fire</button>
        <button className={ctl.tool === 'fire' ? 'active' : ''} onClick={() => ctl.setTool(ctl.tool === 'fire' ? 'select' : 'fire')}>🎯 Click a building to burn</button>
      </div>
      {burning > 0 && <div className="muted small">🔥 {burning} building{burning > 1 ? 's' : ''} burning. Fires can spread in dry weather; rain puts them out sooner.</div>}
    </>
  );
}
