import type { Game } from '../core/game';
import type { Track } from '../core/track';

const NS = 'http://www.w3.org/2000/svg';
/** A geographic operating map, with named stops and live simulated occupancy. */
export class RouteMap {
  readonly element: HTMLElement;
  private player: SVGCircleElement;
  private traffic: SVGCircleElement[];
  private label: HTMLElement;
  private positions: { x: number; z: number; s: number }[] = [];
  private bounds: { minX: number; minZ: number; scale: number };
  constructor(private game: Game, private track: Track) {
    for (let s = 0; s < track.length; s += 35) { const p = track.sample(s).pos; this.positions.push({ x: p.x, z: p.z, s }); }
    const xs = this.positions.map(p => p.x), zs = this.positions.map(p => p.z);
    const minX = Math.min(...xs), minZ = Math.min(...zs), maxX = Math.max(...xs), maxZ = Math.max(...zs);
    this.bounds = { minX, minZ, scale: Math.min(480 / (maxX - minX), 520 / (maxZ - minZ)) };
    this.element = document.createElement('aside'); this.element.id = 'route-map'; this.element.hidden = true;
    this.element.innerHTML = '<div class="map-heading"><b>山手線 / Route map</b><span>Simulated traffic · north ↑</span></div>';
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 620 660'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Yamanote line stations, your train and surrounding services');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', this.positions.map((p, i) => `${i ? 'L' : 'M'}${this.xy(p.x, p.z).join(',')}`).join(' ') + ' Z'); path.setAttribute('class', 'route-line'); svg.append(path);
    for (const st of track.stations) {
      const p = track.sample(st.s).pos; const [x, y] = this.xy(p.x, p.z);
      const dot = document.createElementNS(NS, 'circle'); dot.setAttribute('cx', String(x)); dot.setAttribute('cy', String(y)); dot.setAttribute('r', '3'); dot.setAttribute('class', 'station-dot'); svg.append(dot);
      const label = document.createElementNS(NS, 'text'); const right = x > 310;
      label.setAttribute('x', String(x + (right ? 9 : -9))); label.setAttribute('y', String(y + 3)); label.setAttribute('text-anchor', right ? 'start' : 'end'); label.textContent = st.nameEn; svg.append(label);
    }
    this.traffic = game.ai.map(() => { const d = document.createElementNS(NS, 'circle'); d.setAttribute('r', '2.5'); d.setAttribute('class', 'traffic-dot'); svg.append(d); return d; });
    this.player = document.createElementNS(NS, 'circle'); this.player.setAttribute('r', '6'); this.player.setAttribute('class', 'player-dot'); svg.append(this.player);
    this.label = document.createElement('p'); this.element.append(svg, this.label); document.body.append(this.element);
  }
  private xy(x: number, z: number) { return [85 + (x - this.bounds.minX) * this.bounds.scale, 60 + (z - this.bounds.minZ) * this.bounds.scale]; }
  update() {
    if (this.element.hidden) return;
    const move = (el: SVGCircleElement, track: Track, s: number) => { const p = track.sample(s).pos, [x, y] = this.xy(p.x, p.z); el.setAttribute('cx', String(x)); el.setAttribute('cy', String(y)); };
    move(this.player, this.track, this.game.train.s);
    this.game.ai.forEach((t, i) => move(this.traffic[i], t.loop === 'outer' ? this.game.outer : this.game.inner, t.s));
    this.label.textContent = `● Your train → ${this.game.nextStation.nameEn} · ${this.game.train.v * 3.6 < .5 ? 'Stopped' : Math.round(this.game.train.v * 3.6) + ' km/h'}`;
  }
}
