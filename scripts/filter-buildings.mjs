// Remove building footprints that sit on top of the railway (station halls, over-track buildings, tagged bridges)
// so they do not block the cab view. Keeps everything else within the corridor.
import fs from 'node:fs';
const outer = JSON.parse(fs.readFileSync('public/data/yamanote_outer.json', 'utf8'));
const inner = JSON.parse(fs.readFileSync('public/data/yamanote_inner.json', 'utf8'));
const list = JSON.parse(fs.readFileSync('public/data/buildings.json', 'utf8'));
const lat0 = outer.origin.lat, lon0 = outer.origin.lon, R = 6378137, c0 = Math.cos(lat0 * Math.PI / 180);
const toXY = ([lon, lat]) => [R * (lon - lon0) * Math.PI / 180 * c0, R * (lat - lat0) * Math.PI / 180];
// densify track points to every ~5 m
const trackPts = [];
for (const t of [outer.track, inner.track]) {
  for (let i = 1; i < t.length; i++) {
    const a = toXY(t[i - 1]), b = toXY(t[i]); const d = Math.hypot(b[0] - a[0], b[1] - a[1]); const n = Math.max(1, Math.ceil(d / 5));
    for (let k = 0; k <= n; k++) trackPts.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
}
// spatial hash of track points (cell 20 m)
const cell = 20, hash = new Map();
for (const p of trackPts) { const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`; if (!hash.has(k)) hash.set(k, []); hash.get(k).push(p); }
const near = (x, y, r) => { const out = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const a = hash.get(`${Math.floor(x / cell) + i},${Math.floor(y / cell) + j}`); if (a) for (const p of a) if (Math.hypot(p[0] - x, p[1] - y) <= r) out.push(p); } return out; };
const pip = (poly, [x, y]) => { let ins = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins; } return ins; };
let removed = 0;
const kept = list.filter(b => {
  const poly = b.p.map(toXY);
  const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length, cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  const rad = Math.max(...poly.map(p => Math.hypot(p[0] - cx, p[1] - cy))) + 8;
  const cand = near(cx, cy, rad);
  // remove if any track point lies inside the footprint or within 4.5 m of any vertex/edge (approx via vertices)
  for (const p of cand) { if (pip(poly, p)) { removed++; return false; } }
  for (const v of poly) if (near(v[0], v[1], 4.5).length) { removed++; return false; }
  return true;
});
fs.writeFileSync('public/data/buildings.json', JSON.stringify(kept));
console.log('kept', kept.length, 'removed', removed);
