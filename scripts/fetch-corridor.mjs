// Fetch the OSM corridor (other railways, roads, water, green) within 250 m of the Yamanote outer loop,
// in ~500 m resumable pieces, and write public/data/corridor.json. No npm dependencies.
import fs from 'node:fs';
const route = JSON.parse(fs.readFileSync('public/data/yamanote_outer.json', 'utf8'));
const t = route.track;
const R = 6371000, toRad = d => d * Math.PI / 180;
const dist = (a, b) => { const dLat = toRad(b[1] - a[1]), dLon = toRad(b[0] - a[0]); const x = dLon * Math.cos(toRad((a[1] + b[1]) / 2)); return R * Math.hypot(x, dLat); };
const cum = [0]; for (let i = 1; i < t.length; i++) cum.push(cum[i - 1] + dist(t[i - 1], t[i]));
const total = cum[cum.length - 1];
const PIECE = 500, BUFFER = 250;
const OUT = 'public/data/corridor.json';
const progressFile = 'public/data/corridor.progress.json';
// mail.ru first: it is the only mirror currently returning Tokyo data reliably; overpass-api.de as fallback.
// (overpass.osm.ch has no Japan coverage; kumi.systems / private.coffee time out.)
const MIRRORS = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter'];
const UA = 'japan-rail-sim/0.1';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const prog = fs.existsSync(progressFile) ? JSON.parse(fs.readFileSync(progressFile, 'utf8')) : { done: [], skipped: [], ids: [] };
prog.skipped ??= [];
const seen = new Set(prog.ids);
const out = fs.existsSync(OUT) && prog.done.length ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { rails: [], roads: [], water: [], green: [] };
for (const k of ['rails', 'roads', 'water', 'green']) out[k] ??= [];

const RAIL_KINDS = new Set(['rail', 'subway', 'light_rail', 'tram', 'monorail']);
const ROAD_W = { motorway: 14, trunk: 12, primary: 11, secondary: 9, tertiary: 7.5, residential: 5.5, service: 4, other: 4 };
const ROAD_SKIP = new Set(['footway', 'path', 'steps', 'cycleway', 'bridleway', 'corridor', 'proposed', 'construction', 'platform', 'elevator', 'bus_stop', 'raceway', 'track']);
const roadClass = h => {
  h = h.replace(/_link$/, '');
  if (h in ROAD_W && h !== 'other') return h;
  if (h === 'unclassified' || h === 'living_street') return 'residential';
  return 'other';
};
const GREEN = { park: 'park', garden: 'park', pitch: 'sports', grass: 'grass', forest: 'forest', wood: 'forest', cemetery: 'cemetery', recreation_ground: 'sports' };
const isYes = v => v && v !== 'no';
const coords = w => w.geometry.map(g => [+g.lon.toFixed(6), +g.lat.toFixed(6)]);
const closed = g => g.length >= 4 && g[0].lon === g[g.length - 1].lon && g[0].lat === g[g.length - 1].lat;

function classify(w) {
  const tg = w.tags || {}; if (!w.geometry || w.geometry.length < 2) return null;
  if (tg.railway) {
    if (!RAIL_KINDS.has(tg.railway)) return null;
    const name = tg.name || '';
    if (/山手線/.test(name) && !/山手貨物線/.test(name)) return null; // the Yamanote itself (incl. "山手線;新宿大ガード" bridge segments); keep 山手貨物線 (Saikyo / Shonan-Shinjuku freight tracks)
    const service = tg.service || '';
    let kind = tg.railway;
    if (kind === 'rail' && /^(siding|yard|spur|crossover)$/.test(service)) kind = 'siding';
    const rec = { p: coords(w), name: name || tg['name:en'] || '', kind };
    if (isYes(tg.tunnel)) rec.tunnel = true;
    return ['rails', rec];
  }
  if (tg.highway) {
    if (ROAD_SKIP.has(tg.highway) || tg.area === 'yes') return null;
    const k = roadClass(tg.highway);
    let w_ = parseFloat(String(tg.width || '').replace(',', '.'));
    if (!(w_ > 0)) { const lanes = parseFloat(tg.lanes); if (lanes > 0) w_ = lanes * 3.25; }
    if (!(w_ > 0)) w_ = ROAD_W[k];
    return ['roads', { p: coords(w), w: Math.round(w_ * 10) / 10, k, bridge: isYes(tg.bridge), tunnel: isYes(tg.tunnel) }];
  }
  if (tg.waterway && /^(river|stream|canal)$/.test(tg.waterway)) return ['water', { p: coords(w), w: 6, line: true }];
  if (closed(w.geometry)) {
    if (tg.natural === 'water' || tg.waterway === 'riverbank' || tg.landuse === 'reservoir') return ['water', { p: coords(w) }];
    const g = GREEN[tg.leisure] && /^(park|garden|pitch)$/.test(tg.leisure) ? GREEN[tg.leisure]
      : GREEN[tg.landuse] && /^(grass|forest|cemetery|recreation_ground)$/.test(tg.landuse) ? GREEN[tg.landuse]
      : tg.natural === 'wood' ? 'forest' : null;
    if (g) return ['green', { p: coords(w), k: g }];
  }
  return null;
}

const pieces = Math.ceil(total / PIECE);
console.log(`corridor: ${pieces} pieces of ${PIECE} m, ±${BUFFER} m; already done ${prog.done.length}, skipped ${prog.skipped.length}`);
for (let k = 0; k < pieces; k++) {
  if (prog.done.includes(k)) continue;
  const s0 = k * PIECE, s1 = (k + 1) * PIECE;
  const seg = t.filter((_, i) => cum[i] >= s0 - 60 && cum[i] <= s1 + 60); if (!seg.length) { prog.done.push(k); continue; }
  const dLat = BUFFER / 111320, dLon = BUFFER / (111320 * Math.cos(seg[0][1] * Math.PI / 180));
  const south = Math.min(...seg.map(p => p[1])) - dLat, north = Math.max(...seg.map(p => p[1])) + dLat, west = Math.min(...seg.map(p => p[0])) - dLon, east = Math.max(...seg.map(p => p[0])) + dLon;
  const bbox = `${south.toFixed(6)},${west.toFixed(6)},${north.toFixed(6)},${east.toFixed(6)}`;
  const q = `[out:json][timeout:60];(
way["railway"~"^(rail|subway|light_rail|tram|monorail)$"](${bbox});
way["highway"](${bbox});
way["natural"~"^(water|wood)$"](${bbox});
way["waterway"~"^(river|stream|canal|riverbank)$"](${bbox});
way["landuse"~"^(reservoir|grass|forest|cemetery|recreation_ground)$"](${bbox});
way["leisure"~"^(park|garden|pitch)$"](${bbox});
);out tags geom;`;
  let ok = false;
  for (let attempt = 0; attempt < 4 && !ok; attempt++) {
    const url = MIRRORS[attempt % MIRRORS.length];
    try {
      const ac = new AbortController(); const to = setTimeout(() => ac.abort(), 120000);
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA }, body: 'data=' + encodeURIComponent(q), signal: ac.signal });
      clearTimeout(to);
      if (r.status === 429 || r.status === 504) { console.log(`piece ${k + 1}: status ${r.status} from ${new URL(url).host}, waiting`); await sleep(20000 + attempt * 10000); continue; }
      if (!r.ok) { console.log(`piece ${k + 1}: status ${r.status} from ${new URL(url).host}`); await sleep(5000); continue; }
      const j = await r.json();
      const added = { rails: 0, roads: 0, water: 0, green: 0 };
      for (const w of j.elements) {
        if (w.type !== 'way' || seen.has(w.id)) continue;
        seen.add(w.id);
        const c = classify(w); if (!c) continue;
        out[c[0]].push(c[1]); added[c[0]]++;
      }
      console.log(`piece ${k + 1}/${pieces} (${new URL(url).host}) +rails ${added.rails} +roads ${added.roads} +water ${added.water} +green ${added.green} | totals rails ${out.rails.length} roads ${out.roads.length} water ${out.water.length} green ${out.green.length}`);
      ok = true;
      prog.done.push(k); prog.skipped = prog.skipped.filter(x => x !== k); prog.ids = [...seen];
      fs.writeFileSync(OUT, JSON.stringify(out)); fs.writeFileSync(progressFile, JSON.stringify(prog));
    } catch (e) { console.log(`piece ${k + 1}: attempt ${attempt + 1} error ${e.message}`); await sleep(8000); }
  }
  if (!ok) { console.log(`piece ${k + 1}: FAILED after 4 attempts, skipping`); if (!prog.skipped.includes(k)) prog.skipped.push(k); fs.writeFileSync(progressFile, JSON.stringify(prog)); }
  await sleep(3000); // shared with fetch-buildings.mjs running on the same mirror
}
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`done corridor: rails ${out.rails.length}, roads ${out.roads.length}, water ${out.water.length}, green ${out.green.length}; pieces done ${prog.done.length}/${pieces}, skipped ${prog.skipped.length}${prog.skipped.length ? ' (' + prog.skipped.map(k => k + 1).join(',') + ')' : ''}`);
