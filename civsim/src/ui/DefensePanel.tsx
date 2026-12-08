import { useState } from 'react';
import type { SimController, Tool } from '../app/SimController';
import { TICKS_PER_HOUR } from '../sim/core/constants';
import {
  ABILITIES, DIFFICULTY, HOUSE_LEVELS, REPAIR_COST, STRUCTURES, aliveCount, fortification, roofRange, sellValue, sideName, upgradeCost, waveSize,
  type Ability, type Difficulty,
} from '../sim/game/defense';
import { townName } from '../sim/events/stories';
import { TdSetupBody } from './TdPanel';
import { SurvivorSetupBody } from './SurvivorPanel';
import { PRESETS } from './WorldControls';

const dur = (ticks: number) => {
  const m = Math.max(0, Math.round((ticks / TICKS_PER_HOUR) * 60));
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
};

/** Pick a difficulty and start. */
export function DefenseSetup({ ctl, onClose, initialMode = 'td' }: { ctl: SimController; onClose: () => void; initialMode?: 'town' | 'td' | 'sv' }) {
  const [mode, setMode] = useState<'town' | 'td' | 'sv'>(initialMode);
  const [diff, setDiff] = useState<Difficulty>('normal');
  const cfg = ctl.sim.state.config;
  const [preset, setPreset] = useState(() => PRESETS.findIndex((p) => p.size === cfg.size && p.pop === cfg.population));
  const [threat, setThreat] = useState<'zombie' | 'rage'>('zombie');
  const [fresh, setFresh] = useState(false);
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="panel modal defense-setup" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={onClose}>×</button>
        <div className="mode-tabs">
          <button className={mode === 'td' ? 'active' : ''} onClick={() => setMode('td')}>🧱 Tower Defense<span>Stop them crossing the map</span></button>
          <button className={mode === 'town' ? 'active' : ''} onClick={() => setMode('town')}>🛡 Defend the Town<span>Turn homes into fortresses</span></button>
          <button className={mode === 'sv' ? 'active' : ''} onClick={() => setMode('sv')}>🧍 Survivor<span>Be one person. Make the calls.</span></button>
        </div>
        {mode === 'sv' ? <SurvivorSetupBody ctl={ctl} onClose={onClose} /> : mode === 'td' ? <TdSetupBody ctl={ctl} onClose={onClose} /> : <>
        <p className="muted">Zombies march on {townName(ctl.sim.state.config.seed)} in waves. Turn people's homes into fortresses, lay traps in the streets, and keep the town alive until the army arrives.</p>
        <ul className="how">
          <li><b>🏠 Fortify buildings.</b> Level 1 boards them up. Level 2 sends someone who lives there up on the roof with a rifle. Level 3 is a sniper nest with a searchlight.</li>
          <li><b>Only people at home can shoot.</b> An empty house has nobody on the roof, so fortify homes where people stay.</li>
          <li><b>🪤 Spike traps</b> slow and wound zombies on the streets they march down.</li>
          <li><b>Earn points</b> for every zombie killed and every hour your people stay alive.</li>
        </ul>
        <h4>Difficulty</h4>
        <div className="diff-cards">
          {(Object.keys(DIFFICULTY) as Difficulty[]).map((d) => {
            const x = DIFFICULTY[d];
            const best = ctl.bestScore(d);
            return (
              <button key={d} className={`diff-card ${diff === d ? 'active' : ''}`} onClick={() => setDiff(d)}>
                <b>{x.label}</b>
                <span>{x.waves} waves</span>
                <span>Keep {Math.round(x.goal * 100)}% alive</span>
                <span>💰 {x.points} to start</span>
                {best > 0 && <span className="best">🏆 Best {best}</span>}
              </button>
            );
          })}
        </div>
        <h4>The threat</h4>
        <div className="row gap">
          <button className={threat === 'zombie' ? 'primary' : ''} onClick={() => setThreat('zombie')}>🧟 Classic zombies</button>
          <button className={threat === 'rage' ? 'primary' : ''} onClick={() => setThreat('rage')}>😡 Rage (fast)</button>
        </div>
        <h4>Map size</h4>
        <div className="size-cards">
          <button className={`diff-card ${preset < 0 ? 'active' : ''}`} onClick={() => setPreset(-1)} title="Keep this town's size and population"><b>This town</b><span>{cfg.size}×{cfg.size}</span><span>{cfg.population} people</span></button>
          {PRESETS.map((p, i) => (
            <button key={p.label} className={`diff-card ${preset === i ? 'active' : ''}`} onClick={() => setPreset(i)} title={p.hint}><b>{p.label}</b><span>{p.size}×{p.size}</span><span>{p.pop} people</span></button>
          ))}
        </div>
        <label className="check"><input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} /> Play on a brand-new random town</label>
        <div className="row gap end">
          <button onClick={onClose}>Cancel</button>
          <button className="primary big" onClick={() => { ctl.startDefense(diff, threat, fresh, preset >= 0 ? { size: PRESETS[preset].size, population: PRESETS[preset].pop } : undefined); onClose(); }}>Start defending ▶</button>
        </div>
        <div className="muted small">Starting resets this town to morning of day 1. You can undo it from the pop-up.</div>
        </>}
      </div>
    </div>
  );
}

function ToolBtn({ ctl, tool, icon, label, cost, disabled, title }: { ctl: SimController; tool: Tool; icon: string; label: string; cost: number; disabled?: boolean; title: string }) {
  const g = ctl.sim.state.game!;
  const active = ctl.tool === tool;
  return (
    <button className={`dbtn ${active ? 'active' : ''}`} disabled={disabled || (!active && g.points < cost)} title={title}
      onClick={() => ctl.setTool(active ? 'select' : tool)}>
      <span className="ic">{icon}</span><span className="lb">{label}</span><span className="cost">💰{cost}</span>
    </button>
  );
}

/** In-game HUD: wave timer, town health, points, build tools and abilities. */
export function DefenseHud({ ctl }: { ctl: SimController }) {
  const st = ctl.sim.state;
  const g = st.game!;
  const alive = aliveCount(st), pop = st.residents.length;
  const share = alive / pop;
  const shooters = g.structures.filter((s) => s.kind === 'house' && s.shooter !== null).length;
  const lastWave = g.wave >= g.waves;
  const abilityBtn = (a: Ability) => {
    const spec = ABILITIES[a];
    const cd = (g.cooldowns[a] ?? 0) - st.tick;
    const ready = cd <= 0;
    const title = `${spec.desc}${spec.cooldownH ? ` (cooldown ${spec.cooldownH}h)` : ''}`;
    if (spec.target === 'none') {
      return (
        <button key={a} className="dbtn" disabled={!ready || g.points < spec.cost} title={title}
          onClick={() => ctl.dispatch({ type: 'gameAbility', ability: a })}>
          <span className="ic">{spec.icon}</span><span className="lb">{ready ? spec.name : dur(cd)}</span><span className="cost">💰{spec.cost}</span>
        </button>
      );
    }
    return <ToolBtn key={a} ctl={ctl} tool={a as Tool} icon={spec.icon} label={ready ? spec.name : dur(cd)} cost={spec.cost} disabled={!ready} title={title} />;
  };
  return (
    <aside className="panel outbreak defense-hud">
      <div className="dh-head">
        <div><b>🛡 Defend {townName(st.config.seed)}</b> <span className="muted small">{DIFFICULTY[g.difficulty].label}</span></div>
        <span className="points" title="Points to spend">💰 {g.points}</span>
      </div>
      {g.outcome ? (
        <div className={`wave-box ${g.outcome.won ? 'won' : 'lost'}`}>{g.outcome.won ? '🏆 Victory!' : '☠ Defeat'} <a onClick={() => { ctl.showGameOver = true; ctl.notify(); }}>See results</a></div>
      ) : (
        <div className={`wave-box ${g.nextWaveTick - st.tick < TICKS_PER_HOUR / 2 && !lastWave ? 'soon' : ''}`}>
          {lastWave
            ? <>🚁 The army arrives in <b>{dur(g.nextWaveTick - st.tick)}</b></>
            : <>🧟 Wave <b>{g.wave + 1}</b>/{g.waves} in <b>{dur(g.nextWaveTick - st.tick)}</b> from the <b>{sideName(g.waveSide)}</b> ({waveSize(g, g.wave + 1)} zombies)</>}
        </div>
      )}
      <div className="bar town-bar" title={`You lose if fewer than ${Math.round(g.goal * 100)}% are alive`}>
        <span>Alive</span>
        <div className="track"><div className="fill" style={{ width: `${share * 100}%`, background: share - g.goal > 0.15 ? '#5ad17a' : share - g.goal > 0.05 ? '#f4c84a' : '#ef5b5b' }} /><i className="goal" style={{ left: `${g.goal * 100}%` }} /></div>
        <span className="num">{alive}/{pop}</span>
      </div>
      <div className="bar" title="When the cure reaches 100% you win. Hospital staff work on it; you can fund it too.">
        <span>🧪 Cure</span>
        <div className="track"><div className="fill" style={{ width: `${g.research}%`, background: '#6aa8ff' }} /></div>
        <span className="num">{Math.floor(g.research)}%</span>
      </div>
      <div className="dh-stats muted small">🧟 {st.zombies.length} in town · 🎯 {g.stats.kills} killed · 👤 {shooters} on the roofs</div>

      <h4>Build</h4>
      <div className="dgrid">
        <ToolBtn ctl={ctl} tool="fortify" icon="🏠" label="Fortify" cost={STRUCTURES.house.cost} title={STRUCTURES.house.desc} />
        <ToolBtn ctl={ctl} tool="trap" icon="🪤" label="Spike trap" cost={STRUCTURES.trap.cost} title={STRUCTURES.trap.desc} />
      </div>
      <h4>Emergency</h4>
      <div className="dgrid">{(['arm', 'supplies', 'alert', 'strike', 'research'] as Ability[]).map(abilityBtn)}</div>
      <div className="row gap end"><button className="small-btn" onClick={() => { if (confirm('Give up and stop the game?')) ctl.quitDefense(); }}>Give up</button></div>
    </aside>
  );
}

/** Defence section of the building inspector. */
export function BuildingDefense({ ctl, id }: { ctl: SimController; id: number }) {
  const st = ctl.sim.state;
  const g = st.game;
  if (!g) return null;
  const b = st.world.buildings[id];
  const f = fortification(st, id);
  const over = !!g.outcome;
  if (!f) {
    return (
      <div className="bdef">
        <h4>🛡 Defences</h4>
        <div className="muted small">Not fortified. {b.occupants.length ? `${b.occupants.length} inside right now.` : 'Nobody inside right now.'}</div>
        <button className="primary" disabled={over || g.points < STRUCTURES.house.cost} onClick={() => ctl.dispatch({ type: 'gameFortify', building: id })}>🪵 Board it up · 💰{STRUCTURES.house.cost}</button>
      </div>
    );
  }
  const up = upgradeCost(f);
  const shooter = f.shooter !== null ? st.residents[f.shooter] : null;
  const boards = Math.round(b.barricade ?? 0);
  return (
    <div className="bdef">
      <h4>🛡 Defences · level {f.level}: {HOUSE_LEVELS[f.level - 1].name}</h4>
      <div className="lvl-pips">{HOUSE_LEVELS.map((l, i) => <span key={i} className={i < f.level ? 'on' : ''} title={`${l.name}: ${l.desc}`}>{l.icon}</span>)}</div>
      <div className="bar"><span>🪵 Boards</span><div className="track"><div className="fill" style={{ width: `${boards}%`, background: boards > 60 ? '#c08a4a' : '#ef5b5b' }} /></div><span className="num">{boards}%</span></div>
      {f.level >= 2 && (
        <div className="now">
          {shooter
            ? <>🎯 <a onClick={() => ctl.select({ kind: 'resident', id: shooter.id })}>{shooter.firstName} {shooter.lastName}</a> is on the roof{shooter.armed ? ' (armed)' : ''}. Range {roofRange(f.level)} tiles.</>
            : <span className="warn-text">Nobody is home, so nobody is on the roof.</span>}
          <div className="muted small">{f.kills} zombie{f.kills === 1 ? '' : 's'} shot from here</div>
        </div>
      )}
      <div className="row gap wrap">
        {up !== null && <button className="primary" disabled={over || g.points < up} onClick={() => ctl.dispatch({ type: 'gameUpgrade', id: f.id })}>{HOUSE_LEVELS[f.level].icon} {HOUSE_LEVELS[f.level].name} · 💰{up}</button>}
        {boards < 95 && <button disabled={over || g.points < REPAIR_COST} onClick={() => ctl.dispatch({ type: 'gameRepair', id: f.id })}>🔨 Repair · 💰{REPAIR_COST}</button>}
        <button disabled={over} onClick={() => ctl.dispatch({ type: 'gameSell', id: f.id })}>Sell +{sellValue(f)}</button>
      </div>
      {up !== null && <div className="muted small">{HOUSE_LEVELS[f.level].desc}</div>}
    </div>
  );
}

export function GameOver({ ctl, onSetup }: { ctl: SimController; onSetup: () => void }) {
  const g = ctl.sim.state.game;
  if (!g?.outcome) return null;
  const o = g.outcome;
  const close = () => { ctl.showGameOver = false; ctl.notify(); };
  const best = ctl.bestScore(g.difficulty);
  return (
    <div className="modal-back" onClick={close}>
      <div className={`panel modal gameover ${o.won ? 'won' : 'lost'}`} onClick={(e) => e.stopPropagation()}>
        <div className="go-title">{o.won ? '🏆 Victory!' : '☠ The town has fallen'}</div>
        {o.won && <div className="stars">{[1, 2, 3].map((i) => <span key={i} className={i <= o.stars ? 'on' : ''}>★</span>)}</div>}
        <p>{o.reason}</p>
        <div className="go-stats">
          <div><b>{o.survivors}</b><span>of {o.population} alive</span></div>
          <div><b>{o.kills}</b><span>zombies killed</span></div>
          <div><b>{g.wave}</b><span>of {g.waves} waves</span></div>
          <div><b>{o.score}</b><span>score{o.won && o.score >= best ? ' · best!' : ''}</span></div>
        </div>
        <div className="row gap end">
          <button onClick={close}>Keep watching</button>
          <button onClick={() => { close(); onSetup(); }}>Change difficulty</button>
          <button className="primary" onClick={() => { close(); ctl.startDefense(g.difficulty, g.threat); }}>Play again</button>
        </div>
      </div>
    </div>
  );
}
