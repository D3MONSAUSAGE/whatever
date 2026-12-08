import { useEffect, useMemo, useRef, useState } from 'react';
import { SimController, SPEEDS, isTdTool } from '../app/SimController';
import { PieceInspector, TdGameOver, TdHud } from './TdPanel';
import { PIECE_INFO, TOWERS } from '../sim/game/td';
import { formatClock, hourOfDay } from '../sim/core/clock';
import { useController } from './useController';
import { ResidentInspector } from './ResidentInspector';
import { BuildingInspector } from './BuildingInspector';
import { ZombieInspector } from './ZombieInspector';
import { OutbreakPanel } from './OutbreakPanel';
import { GamePanel, ToastView } from './GamePanel';
import { StoriesPanel } from './StoriesPanel';
import { Newspaper } from './Newspaper';
import { DefenseHud, DefenseSetup, GameOver } from './DefensePanel';
import { ChoiceCard, SurvivorEnd, SurvivorHud } from './SurvivorPanel';
import { ABILITIES } from '../sim/game/defense';
import { currentWeather, powerOut, WEATHER_ICON, WEATHER_LABEL } from '../sim/events/weather';
import { STATUS_COLORS, statusOf } from '../render/residents';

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
  const [showGame, setShowGame] = useState(false);
  const [showStories, setShowStories] = useState(false);
  const [showDefSetup, setShowDefSetup] = useState(false);
  const [setupMode, setSetupMode] = useState<'town' | 'td' | 'sv'>('td');

  useEffect(() => {
    ctl.attach(host.current!);
    (window as unknown as { civsim: SimController }).civsim = ctl; // dev console access
    if (ctl.saves.some((s) => s.slot === 'auto')) {
      const a = ctl.saves.find((s) => s.slot === 'auto')!;
      ctl.showToast(`Continue your last session? (${a.seed}, ${a.clock})`, 'info', { label: 'Continue', run: () => void ctl.loadSlot('auto') });
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void ctl.saveSlot('quick', 'Quick save'); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key.toLowerCase() === 't' || e.key.toLowerCase() === 'g') setShowGame((v) => !v);
      if (e.key.toLowerCase() === 'v') ctl.setInfectionView(!ctl.infectionView);
      if (e.key === 'Escape') { setShowGame(false); setShowDefSetup(false); if (ctl.paperDay !== null) { ctl.paperDay = null; ctl.notify(); } if (ctl.director) ctl.setDirector(false); }
      if (e.code === 'Space') { e.preventDefault(); ctl.togglePause(); }
      if (e.key === 'Escape') { if (ctl.tool !== 'select') ctl.setTool('select'); else ctl.select(null); }
      if (e.key.toLowerCase() === 'o') { setShowLab((v) => !v); setShowStories(false); }
      if (e.key.toLowerCase() === 'n') { setShowStories((v) => !v); setShowLab(false); }
      if (e.key.toLowerCase() === 'f') ctl.setDirector(!ctl.director);
      if (e.key.toLowerCase() === 'm') { ctl.audio.setMuted(!ctl.audio.muted); ctl.notify(); }
      if (e.key.toLowerCase() === 'c') ctl.setFollow(!ctl.follow);
      if (e.key.toLowerCase() === 'b') {
        const s = ctl.sim.state;
        if (s.game && !s.game.outcome) ctl.setTool(ctl.tool === 'fortify' ? 'select' : 'fortify');
        else if (s.td && !s.td.outcome) ctl.setTool(ctl.tool === 'wall' ? 'select' : 'wall');
        else { setSetupMode('td'); setShowDefSetup((v) => !v); }
      }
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
    <div className={`app ${ctl.director ? 'directing' : ''}`}>
      <div
        className={`viewport ${ctl.tool !== 'select' ? 'tool' : ''}`}
        ref={host}
        onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY }; if (e.button === 0) ctl.pointerDown(e.clientX, e.clientY); }}
        onPointerUp={(e) => {
          ctl.pointerUp();
          const d = down.current;
          if (d && e.button === 0 && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) ctl.click(e.clientX, e.clientY);
          down.current = null;
        }}
        onDoubleClick={(e) => ctl.click(e.clientX, e.clientY, true)}
        onPointerMove={(e) => { if (ctl.tool !== 'select') ctl.hover(e.clientX, e.clientY); }}
        onPointerLeave={() => { ctl.pointerUp(); if (ctl.renderer) ctl.renderer.tdGhost = null; }}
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
          <span className="wx-icon" title={`${WEATHER_LABEL[currentWeather(st)]}${powerOut(st) ? ' · Blackout' : ''}`}>{WEATHER_ICON[currentWeather(st)]}{powerOut(st) ? '⚡' : ''}</span>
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
        <button className={showGame ? 'active' : ''} onClick={() => setShowGame(!showGame)} title="New town, reset, save & load (T)">🏙<span className="lbl"> Town</span></button>
        <button className={`view-toggle ${ctl.infectionView ? 'active' : ''}`} onClick={() => ctl.setInfectionView(!ctl.infectionView)} title="Infection view (V)">👁<span className="lbl"> Infection</span></button>
        <button className={showStories ? 'active' : ''} onClick={() => { setShowStories(!showStories); setShowLab(false); }} title="Stories, heroes & newspapers (N)">📖<span className="lbl"> Stories</span></button>
        <button className={`director-toggle ${ctl.director ? 'active' : ''}`} onClick={() => ctl.setDirector(!ctl.director)} title="Director: the camera finds the action by itself (F)">🎬<span className="lbl"> Director</span></button>
        <button className="survivor-toggle" onClick={() => { if (st.survivor && !st.survivor.outcome) { setShowLab(false); setShowStories(false); ctl.findMe(); } else { setSetupMode('sv'); setShowDefSetup(true); } }} title="Survivor: make a character and try to live through it">🧍<span className="lbl"> Survivor</span></button>
        <button className={`defend-toggle ${(st.game && !st.game.outcome) || (st.td && !st.td.outcome) ? 'active' : ''}`} onClick={() => { if ((st.game && !st.game.outcome) || (st.td && !st.td.outcome)) { setShowLab(false); setShowStories(false); } else { setSetupMode('td'); setShowDefSetup(true); } }} title="Games: tower defence and Defend the Town (B)">🛡<span className="lbl"> Defend</span></button>
        <button className={`lab-toggle ${showLab ? 'active' : ''}`} onClick={() => { setShowLab(!showLab); setShowStories(false); }} title="Outbreak Lab (O)">☣<span className="lbl"> Outbreak</span></button>
      </header>


      {st.game && !showLab && !showStories && !ctl.director && <DefenseHud ctl={ctl} />}
      {showDefSetup && <DefenseSetup ctl={ctl} initialMode={setupMode} onClose={() => setShowDefSetup(false)} />}
      {st.survivor && !showLab && !showStories && !ctl.director && <SurvivorHud ctl={ctl} />}
      {st.survivor?.pending && <ChoiceCard ctl={ctl} />}
      {ctl.showSvEnd && st.survivor?.outcome && <SurvivorEnd ctl={ctl} onSetup={() => { setSetupMode('sv'); setShowDefSetup(true); }} />}
      {st.td && !showLab && !showStories && !ctl.director && <TdHud ctl={ctl} />}
      {ctl.showGameOver && (st.td ? <TdGameOver ctl={ctl} onSetup={() => setShowDefSetup(true)} /> : <GameOver ctl={ctl} onSetup={() => setShowDefSetup(true)} />)}
      {showLab && <OutbreakPanel key={ctl.generation} ctl={ctl} onClose={() => { setShowLab(false); ctl.setTool('select'); }} />}
      {ctl.tool !== 'select' && (
        <div className="panel tool-banner">
          {ctl.tool === 'infect' ? `🎯 Click a person to infect them with ${activeP?.name ?? 'the disease'}`
            : ctl.tool === 'fire' ? '🔥 Click a building to set it on fire'
            : ctl.tool === 'zombie' ? `🧟 Click the ground to drop a zombie (${activeP?.name ?? ''})`
            : ctl.tool === 'fortify' ? '🏠 Click buildings to board them up (green ring = rooftop range at level 2). Click a fortified one to upgrade it.'
            : ctl.tool === 'trap' ? '🪤 Click streets to lay spike traps'
            : ctl.tool === 'wall' ? '🧱 Click or drag across streets to build walls (💰5 each). The dotted line shows the route the zombies will take.'
            : isTdTool(ctl.tool) ? `${PIECE_INFO[ctl.tool].icon} Click a rooftop, garden or street to place a ${TOWERS[ctl.tool].name} (💰${TOWERS[ctl.tool].cost}). The ring shows its range.`
            : !(ctl.tool in ABILITIES) ? ''
            : `${ABILITIES[ctl.tool as keyof typeof ABILITIES].icon} ${ctl.tool === 'strike' ? 'Click where the airstrike should hit' : `Click a building: ${ABILITIES[ctl.tool as keyof typeof ABILITIES].desc}`}`}
          <button onClick={() => ctl.setTool('select')}>Done (Esc)</button>
        </div>
      )}

      {sel?.kind === 'resident' && <ResidentInspector ctl={ctl} id={sel.id} />}
      {sel?.kind === 'building' && <BuildingInspector ctl={ctl} id={sel.id} />}
      {sel?.kind === 'piece' && <PieceInspector ctl={ctl} id={sel.id} />}
      {sel?.kind === 'zombie' && <ZombieInspector ctl={ctl} zombie={ctl.sim.state.zombies.find((z) => z.id === sel.id) ?? null} />}

      <EventLog ctl={ctl} />
      {!st.survivor?.pending && <ToastView ctl={ctl} />}
      {showStories && <StoriesPanel key={ctl.generation} ctl={ctl} onClose={() => setShowStories(false)} />}
      {ctl.director && (
        <>
          <div className="letterbox top" /><div className="letterbox bottom" />
          <div className="director-caption">🎬 {ctl.directorShot?.text ?? 'Looking for the action…'}<span className="muted small"> · drag or press F to take over</span></div>
        </>
      )}
      {ctl.paperDay !== null && <Newspaper ctl={ctl} day={ctl.paperDay} onClose={() => { ctl.paperDay = null; ctl.notify(); }} />}
      {ctl.infectionView && <ViewLegend ctl={ctl} />}
      {showGame && <GamePanel ctl={ctl} onClose={() => setShowGame(false)} />}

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
          <div>Space pause · 1–6 speed · C follow · Esc deselect · B defend / build walls · O outbreak lab · M mute · T town &amp; saves · V infection view · N stories · F director</div>
        </div>
      )}
    </div>
  );
}

function EventLog({ ctl }: { ctl: SimController }) {
  const ev = ctl.sim.state.events.slice(-7).reverse();
  return (
    <div className="panel log">
      {ev.map((e, i) => (
        <div key={`${e.tick}-${i}`} className={`log-row k-${e.kind}`} title={e.x !== undefined ? 'Go there' : undefined}
          onClick={() => { if (e.x !== undefined) ctl.jumpTo(e.x, e.z!, e.actors[0] ?? null); else if (e.actors[0] !== undefined) ctl.select({ kind: 'resident', id: e.actors[0] }); }}>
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

function ViewLegend({ ctl }: { ctl: SimController }) {
  const st = ctl.sim.state;
  const n = { healthy: 0, infected: 0, zombie: 0, recovered: 0, dead: 0 };
  for (const r of st.residents) n[statusOf(r)]++;
  n.zombie = st.zombies.length;
  const breached = Object.keys(st.breaches ?? {}).length;
  const rows: [keyof typeof n, string][] = [['healthy', 'Healthy'], ['infected', 'Infected'], ['zombie', 'Zombies'], ['recovered', 'Recovered'], ['dead', 'Dead']];
  const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
  return (
    <div className="panel legend-panel">
      <div className="lp-title">👁</div>
      {rows.map(([k, label]) => (
        <div key={k} className="lp-row"><i style={{ background: css(STATUS_COLORS[k]) }} />{label}<b>{n[k]}</b></div>
      ))}
      <div className="lp-note" title="Labels above buildings show who's inside, zombies at the door and break-ins">🏠 labels: inside · 🧟 at door · <span className="lp-br">💥 {breached} break-in{breached === 1 ? '' : 's'}</span></div>
      <button className="close" title="Close (V)" onClick={() => ctl.setInfectionView(false)}>×</button>
    </div>
  );
}
