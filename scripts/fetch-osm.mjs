import fs from 'node:fs';
const q = fs.readFileSync('scripts/query-rel.overpassql','utf8');
const mirrors = ['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter','https://overpass.private.coffee/api/interpreter'];
for (const url of mirrors) {
  try {
    const r = await fetch(url, {method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded','User-Agent':'japan-rail-sim/0.1 (dev)'}, body:'data='+encodeURIComponent(q)});
    console.log(url, r.status);
    if (!r.ok) continue;
    const j = await r.json();
    fs.writeFileSync('public/data/yamanote_rel.json', JSON.stringify(j));
    console.log('elements', j.elements.length, 'ways', j.elements.filter(e=>e.type==='way').length, 'stations', j.elements.filter(e=>e.type==='node'&&e.tags&&e.tags.railway==='station').length);
    process.exit(0);
  } catch(e) { console.log(url, 'err', e.message); }
}
process.exit(1);
