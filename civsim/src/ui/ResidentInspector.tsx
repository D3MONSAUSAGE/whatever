import type { SimController } from '../app/SimController';
import { describeAction } from '../sim/agents/brain';
import { formatClock } from '../sim/core/clock';
import { ZombieInspector } from './ZombieInspector';

const CONDITION: Record<string, string> = { healthy: 'Healthy', incubating: 'Infected (no symptoms yet)', sick: 'Sick', recovered: 'Recovered', dead: 'Dead', zombie: 'Zombie' };
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function Bar({ label, value, invert = false }: { label: string; value: number; invert?: boolean }) {
  const good = invert ? 100 - value : value;
  const color = good > 60 ? '#5ad17a' : good > 30 ? '#f4c84a' : '#ef5b5b';
  return (
    <div className="bar">
      <span>{label}</span>
      <div className="track"><div className="fill" style={{ width: `${value}%`, background: color }} /></div>
      <span className="num">{Math.round(value)}</span>
    </div>
  );
}

export function ResidentInspector({ ctl, id }: { ctl: SimController; id: number }) {
  const st = ctl.sim.state;
  const r = st.residents[id];
  if (!r) return null;
  if (r.condition === 'zombie') return <ZombieInspector ctl={ctl} zombie={st.zombies.find((z) => z.fromResident === r.id) ?? null} />;
  const b = st.world.buildings;
  const where = r.state === 'inside' && r.insideId !== null ? `Inside ${b[r.insideId].name}` : r.state === 'walking' ? (r.targetBuilding !== null ? `Walking to ${b[r.targetBuilding].name}` : 'Walking to the park') : 'Outdoors';
  const d = r.lastDecision;
  return (
    <aside className="panel inspector">
      <button className="close" onClick={() => ctl.select(null)}>×</button>
      <div className="who">
        <div className="avatar" style={{ background: hex(r.appearance.shirt) }}>
          <div className="avatar-hair" style={{ background: hex(r.appearance.hair) }} />
          <div className="avatar-face" style={{ background: hex(r.appearance.skin) }} />
        </div>
        <div>
          <div className="name">{r.firstName} {r.lastName}</div>
          <div className="muted">{r.age} · {r.occupation}{r.workId !== null && r.occupation !== 'Student' ? ` @ ${b[r.workId].name}` : ''}</div>
          <div className="muted">Home: <a onClick={() => ctl.select({ kind: 'building', id: r.homeId })}>{b[r.homeId].name}</a></div>
        </div>
      </div>
      <div className="row gap">
        {r.condition !== 'dead' && <button className={ctl.follow ? 'primary' : ''} onClick={() => ctl.setFollow(!ctl.follow)}>{ctl.follow ? '◉ Following' : '◎ Follow'}</button>}
        {r.shift && <span className="chip">Shift {r.shift[0]}:00–{r.shift[1]}:00</span>}
      </div>

      <h4>Health status</h4>
      <div className="now">
        <span className={`cond ${r.condition}`}>{CONDITION[r.condition]}</span>
        {r.infection && st.pathogens[r.infection.pathogen] && <> — {st.pathogens[r.infection.pathogen].name}, {r.infection.stage} since {formatClock(r.infection.since).split('· ')[1]}</>}
        {r.immune.length > 0 && <div className="muted small">Immune to: {r.immune.map((i) => st.pathogens[i]?.name).filter(Boolean).join(', ')}</div>}
      </div>

      <h4>Now</h4>
      <div className="now"><b>{describeAction(r.action)}</b> — {where}</div>

      <h4>Needs</h4>
      <Bar label="Health" value={r.needs.health} />
      <Bar label="Hunger" value={r.needs.hunger} invert />
      <Bar label="Energy" value={r.needs.energy} />
      <Bar label="Social" value={r.needs.social} />
      <Bar label="Fear" value={r.needs.fear} invert />

      {d && (
        <>
          <h4>Why? <span className="muted small">decided {formatClock(d.tick).split('· ')[1]}</span></h4>
          <div className="decisions">
            {d.candidates.slice(0, 4).map((c, i) => (
              <div key={c.action} className={`decision ${i === 0 ? 'chosen' : ''}`}>
                <div className="dhead"><span>{i === 0 ? '✔ ' : ''}{describeAction(c.action)}</span><span className="num">{c.score.toFixed(2)}</span></div>
                <div className="factors">
                  {c.factors.map((f) => <span key={f.label} className={f.value >= 0 ? 'pos' : 'neg'}>{f.label} {f.value >= 0 ? '+' : ''}{f.value.toFixed(2)}</span>)}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <h4>Personality</h4>
      <div className="traits">
        {Object.entries(r.traits).map(([k, v]) => <span key={k} className="chip">{k} {Math.round(v * 100)}</span>)}
      </div>

      <h4>Relationships</h4>
      <div className="rels">
        {r.relationships.length === 0 && <span className="muted">None yet</span>}
        {r.relationships.slice(0, 10).map((rel) => {
          const o = st.residents[rel.id];
          return <a key={rel.id} className="chip link" onClick={() => ctl.select({ kind: 'resident', id: rel.id })}>{rel.kind}: {o.firstName} {o.lastName}</a>;
        })}
      </div>

      <h4>Inventory</h4>
      <div className="traits">{r.inventory.map((i) => <span key={i.item} className="chip">{i.item}{i.qty > 1 ? ` ×${i.qty}` : ''}</span>)}</div>

      <h4>Memories</h4>
      <ul className="mem">{r.memories.slice(-5).reverse().map((m, i) => <li key={i}>{m.text}</li>)}</ul>
    </aside>
  );
}
