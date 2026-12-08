import type { SimController } from '../app/SimController';
import type { Zombie } from '../sim/core/types';

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function nearestName(ctl: SimController, x: number, z: number) {
  let best = '', bd = Infinity;
  for (const b of ctl.sim.state.world.buildings) {
    const d = Math.hypot(b.door.x + 0.5 - x, b.door.z + 0.5 - z);
    if (d < bd) { bd = d; best = b.name; }
  }
  return best;
}

/** Inspector for a zombie: either one from out of town, or a resident who turned. */
export function ZombieInspector({ ctl, zombie }: { ctl: SimController; zombie: Zombie | null; residentId?: number }) {
  const st = ctl.sim.state;
  const zb = zombie;
  if (!zb) return null;
  const was = zb.fromResident !== null ? st.residents[zb.fromResident] : null;
  const p = st.pathogens[zb.pathogen];
  const prey = zb.targetId !== null ? st.residents[zb.targetId] : null;
  const siege = zb.siegeId !== null ? st.world.buildings[zb.siegeId] : null;
  const indoors = zb.insideId != null ? st.world.buildings[zb.insideId] : null;
  const doing = indoors ? <>Loose inside <a onClick={() => ctl.select({ kind: 'building', id: indoors.id })}>{indoors.name}</a>{indoors.occupants.length ? `, after the ${indoors.occupants.length} ${indoors.occupants.length === 1 ? 'person' : 'people'} still in there` : ''}</>
    : prey ? <>Hunting <a onClick={() => ctl.select({ kind: 'resident', id: prey.id })}>{prey.firstName} {prey.lastName}</a></>
    : siege ? <>Clawing at the door of <a onClick={() => ctl.select({ kind: 'building', id: siege.id })}>{siege.name}</a></>
    : <>Shambling around near {nearestName(ctl, zb.x, zb.z)}</>;
  const family = was ? was.relationships.filter((r) => r.kind !== 'coworker').slice(0, 6) : [];
  return (
    <aside className="panel inspector zombie-insp">
      <button className="close" onClick={() => ctl.select(null)}>×</button>
      <div className="who">
        <div className="avatar" style={{ background: hex(zb.appearance.shirt) }}>
          <div className="avatar-hair" style={{ background: hex(zb.appearance.hair) }} />
          <div className="avatar-face" style={{ background: '#7fae5a' }} />
        </div>
        <div>
          <div className="name">🧟 {was ? `${was.firstName} ${was.lastName}` : 'Unknown zombie'}</div>
          <div className="muted">{was ? `Was ${was.age}, ${was.occupation.toLowerCase()}` : 'Wandered in from out of town'}</div>
          {was && <div className="muted">Home was <a onClick={() => ctl.select({ kind: 'building', id: was.homeId })}>{st.world.buildings[was.homeId].name}</a></div>}
        </div>
      </div>
      <div className="row gap">
        <button className={ctl.follow ? 'primary' : ''} onClick={() => ctl.setFollow(!ctl.follow)}>{ctl.follow ? '◉ Following' : '◎ Follow'}</button>
        {p && <span className="chip" style={{ borderColor: hex(p.color) }}>{p.name}</span>}
      </div>
      <h4>Now</h4>
      <div className="now"><b>{doing}</b></div>
      <h4>Record</h4>
      <div className="traits">
        <span className="chip neg">🦷 Bit {zb.bites} {zb.bites === 1 ? 'person' : 'people'}</span>
      </div>
      {was && family.length > 0 && (
        <>
          <h4>Left behind</h4>
          <div className="rels">
            {family.map((rel) => {
              const o = st.residents[rel.id];
              const tag = o.condition === 'dead' ? ' 🕯' : o.condition === 'zombie' ? ' 🧟' : '';
              return <a key={rel.id} className="chip link" onClick={() => ctl.select({ kind: 'resident', id: o.id })}>{rel.kind}: {o.firstName}{tag}</a>;
            })}
          </div>
        </>
      )}
      {was && was.memories.length > 0 && (
        <>
          <h4>Last memories</h4>
          <ul className="mem">{was.memories.slice(-4).reverse().map((m, i) => <li key={i}>{m.text}</li>)}</ul>
        </>
      )}
    </aside>
  );
}
