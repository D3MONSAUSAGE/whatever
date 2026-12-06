import type { SimController } from '../app/SimController';
import type { DaySummary } from '../sim/core/types';
import { townName } from '../sim/events/stories';
import { WEATHER_ICON, WEATHER_LABEL } from '../sim/events/weather';
import { hashString } from '../sim/core/rng';

const pick = <T,>(arr: T[], seed: number) => arr[seed % arr.length];

function headline(d: DaySummary, prev: DaySummary | undefined, town: string, seed: number): { head: string; sub: string } {
  const T = town.toUpperCase();
  const lost = d.deaths + d.turned;
  const top = d.stories[0]?.text;
  if (d.alive === 0) return { head: `${T} FALLS`, sub: 'No survivors as the dead take the streets' };
  if (d.stories.some((s) => s.text.startsWith('The outbreak is over'))) return { head: "IT'S OVER", sub: d.stories.find((s) => s.text.startsWith('The outbreak is over'))!.text };
  if (d.zombies > 0 && (!prev || prev.zombies === 0) && d.turned > 0) return { head: 'THE DEAD WALK', sub: top ?? `${d.turned} residents have turned` };
  if (d.zombies > d.alive) return { head: 'ZOMBIES OUTNUMBER THE LIVING', sub: `${d.alive} survivors hold out against ${d.zombies} undead` };
  if (lost >= 10) return { head: `BLACK DAY: ${lost} LOST`, sub: top ?? 'The town mourns' };
  if (d.breakins >= 3) return { head: 'HOMES UNDER SIEGE', sub: `${d.breakins} break-ins as zombies batter down doors` };
  if (d.stopped >= 3) return { head: `${T} FIGHTS BACK`, sub: `Residents stop ${d.stopped} zombies${d.hero ? `, led by ${d.hero.name}` : ''}` };
  if (d.infections >= 12) return { head: `SICKNESS SWEEPS ${T}`, sub: `${d.infections} new cases as clinics fill up` };
  if (d.fires > 0) return { head: d.fires > 1 ? `BLAZES ROCK ${T}` : `FIRE IN ${T}`, sub: `${d.fires} building${d.fires > 1 ? 's' : ''} caught fire` };
  if (lost > 0) return { head: `${lost} DEAD AS OUTBREAK GROWS`, sub: top ?? '' };
  if (d.infections > 0) return { head: 'MYSTERY ILLNESS REPORTED', sub: `${d.infections} residents fall ill. Doctors urge calm` };
  if (d.weather.includes('storm')) return { head: `STORM BATTERS ${T}`, sub: 'Residents shelter as thunder rolls over town' };
  if (d.weather.includes('fog')) return { head: 'TOWN VANISHES IN FOG', sub: "Commuters can't see past their noses" };
  if (d.weather.includes('rain')) return { head: 'RAIN, RAIN, GO AWAY', sub: 'Umbrella sales soar as showers soak the streets' };
  return pick([
    { head: `A QUIET DAY IN ${T}`, sub: 'Nothing to report, and that is just how we like it' },
    { head: 'COFFEE SALES HIT RECORD HIGH', sub: 'Local cafés say business has never been better' },
    { head: 'PARK BENCHES DECLARED "VERY NICE"', sub: 'Residents enjoy a sunny afternoon outdoors' },
    { head: 'ALL QUIET ON MAIN STREET', sub: 'Police report a peaceful day across town' },
  ], seed);
}

const CLASSIFIEDS = [
  'FOR SALE: Baseball bat, lightly used. No questions.',
  'LOST: Cat named Biscuit. Answers to tuna.',
  'WANTED: Plywood, nails, and a brave friend.',
  'Bean There Café: buy one latte, get one latte.',
  'Piano lessons. Quiet ones. Very quiet ones.',
  'Garden gnome collection, slightly bitten.',
  'Room to rent. Sturdy door. Very sturdy door.',
  'Lakeview School bake sale postponed until further notice.',
];

export function Newspaper({ ctl, day, onClose }: { ctl: SimController; day: number; onClose: () => void }) {
  const st = ctl.sim.state;
  const days = st.story.days;
  const i = days.findIndex((d) => d.day === day);
  if (i < 0) return null;
  const d = days[i];
  const prev = days[i - 1];
  const town = townName(st.config.seed);
  const seed = hashString(`${st.config.seed}:${day}`);
  const { head, sub } = headline(d, prev, town, seed);
  const stories = d.stories.filter((s) => s.text !== sub).slice(0, 5);
  const wx = d.weather.map((w) => `${WEATHER_ICON[w]} ${WEATHER_LABEL[w]}`).join(' → ');
  const ads = [pick(CLASSIFIEDS, seed), pick(CLASSIFIEDS, seed >>> 3 | 1)].filter((a, k, arr) => arr.indexOf(a) === k);
  const goPrev = prev ? () => { ctl.paperDay = prev.day; ctl.notify(); } : null;
  const next = days[i + 1];
  const goNext = next ? () => { ctl.paperDay = next.day; ctl.notify(); } : null;

  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="paper">
        <button className="close dark" onClick={onClose}>×</button>
        <div className="masthead">
          <div className="mast-small">Est. Day 1 · Price: one tin of beans</div>
          <div className="mast-title">The {town} Gazette</div>
          <div className="mast-rule"><span>Day {d.day}</span><span>{wx}</span><span>{d.alive} of {d.population} residents alive</span></div>
        </div>
        <h1 className="headline">{head}</h1>
        {sub && <div className="subhead">{sub}</div>}
        <div className="cols">
          <div className="col main-col">
            {stories.length ? stories.map((s, k) => (
              <p key={k} className={k === 0 ? 'lead' : ''}>
                {s.text}.{s.actor !== undefined && st.residents[s.actor] && <a className="readmore" onClick={() => { onClose(); const r = st.residents[s.actor!]; ctl.select({ kind: 'resident', id: r.id }, r.condition !== 'dead' && r.state !== 'inside'); }}> More »</a>}
              </p>
            )) : <p className="lead">Life went on as usual in {town}. Residents went to work, children went to school, and the cafés did a roaring trade.</p>}
            {d.hero && (
              <div className="hero-box">
                <div className="box-title">★ Hero of the day</div>
                <b>{d.hero.name}</b> stopped {d.hero.stopped} zombie{d.hero.stopped > 1 ? 's' : ''}. The town owes them a drink.
              </div>
            )}
          </div>
          <div className="col side-col">
            <div className="box">
              <div className="box-title">By the numbers</div>
              <table><tbody>
                <tr><td>New infections</td><td>{d.infections}</td></tr>
                <tr><td>Deaths</td><td>{d.deaths}</td></tr>
                <tr><td>Turned</td><td>{d.turned}</td></tr>
                <tr><td>Recovered</td><td>{d.recoveries}</td></tr>
                <tr><td>Zombies stopped</td><td>{d.stopped}</td></tr>
                <tr><td>Break-ins</td><td>{d.breakins}</td></tr>
                <tr><td>Fires</td><td>{d.fires}</td></tr>
                <tr><td>Zombies roaming</td><td>{d.zombies}</td></tr>
              </tbody></table>
            </div>
            {d.lost.length > 0 && (
              <div className="box">
                <div className="box-title">In memoriam</div>
                <div className="obits">{d.lost.slice(0, 14).join(' · ')}{d.lost.length > 14 ? ` · and ${d.lost.length - 14} more` : ''}</div>
              </div>
            )}
            <div className="box">
              <div className="box-title">Classifieds</div>
              {ads.map((a) => <div key={a} className="ad">{a}</div>)}
            </div>
          </div>
        </div>
        <div className="paper-nav">
          <button disabled={!goPrev} onClick={() => goPrev?.()}>‹ Day {prev?.day ?? ''}</button>
          <span>Edition {d.day} of {days[days.length - 1].day}</span>
          <button disabled={!goNext} onClick={() => goNext?.()}>Day {next?.day ?? ''} ›</button>
        </div>
      </div>
    </div>
  );
}
