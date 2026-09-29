// Build continuous Yamanote loops (outer & inner) from OSM route relations with geometry.
import fs from 'node:fs';
const rel = JSON.parse(fs.readFileSync('public/data/yamanote_rel.json','utf8'));
const raw = JSON.parse(fs.readFileSync('public/data/yamanote_raw.json','utf8'));
const wayTags = new Map(); for (const e of raw.elements) if (e.type==='way') wayTags.set(e.id, e.tags||{});
const R=6371000, toRad=d=>d*Math.PI/180;
const dist=(a,b)=>{const dLat=toRad(b[1]-a[1]),dLon=toRad(b[0]-a[0]);const x=dLon*Math.cos(toRad((a[1]+b[1])/2));return R*Math.hypot(x,dLat);};
const key=p=>p[0].toFixed(7)+','+p[1].toFixed(7);

function build(r, outName){
  const ways = r.members.filter(m=>m.type==='way'&&m.role===''&&m.geometry);
  // Order ways: relation order is usually sorted; but handle reversed geometries by endpoint matching.
  const coords=[]; let lastKey=null;
  let prevEnd=null;
  for (const w of ways){
    let g=w.geometry.map(p=>[p.lon,p.lat]);
    if (prevEnd){ const dS=dist(prevEnd,g[0]), dE=dist(prevEnd,g[g.length-1]); if(dE<dS) g.reverse(); if(Math.min(dS,dE)>50) console.warn(outName,'gap',Math.min(dS,dE).toFixed(0),'m at way',w.ref); }
    prevEnd=g[g.length-1];
    const t=wayTags.get(w.ref)||{};
    const kind=t.tunnel?'tunnel':t.bridge?'bridge':t.embankment?'embankment':'ground';
    const ms=Number(t.maxspeed||90);
    for(const p of g){ const k=key(p); if(k===lastKey) continue; coords.push([p[0],p[1],kind,ms]); lastKey=k; }
  }
  const cum=[0]; for(let i=1;i<coords.length;i++) cum.push(cum[i-1]+dist(coords[i-1],coords[i]));
  const total=cum[cum.length-1];
  const snap=(lon,lat)=>{let best=0,bd=1e12;for(let i=0;i<coords.length;i++){const d=dist([lon,lat],coords[i]);if(d<bd){bd=d;best=i;}}return {s:cum[best],d:bd};};
  const stops=r.members.filter(m=>m.type==='node'&&m.role==='stop');
  // need station names: look up in raw nodes (stop_position nodes may be in raw? they're not stations). Use nearest station node with JY ref or name match.
  const stNodes=raw.elements.filter(e=>e.type==='node'&&e.tags&&e.tags.railway==='station'&&(e.tags.operator||'').includes('東日本'));
  const stations=[]; const seen=new Set();
  for (const m of stops){
    let best=null,bd=1e9; for(const n of stNodes){const d=dist([m.lon,m.lat],[n.lon,n.lat]); if(d<bd){bd=d;best=n;}}
    if(!best) continue;
    const sn=snap(m.lon,m.lat);
    const code=(/JY\d\d/.exec(best.tags.ref||'')||[])[0]||null;
    const name=best.tags.name; if(seen.has(name+'@'+Math.round(sn.s/500))) continue; seen.add(name+'@'+Math.round(sn.s/500));
    stations.push({code,name,nameEn:best.tags['name:en'],nameHira:best.tags['name:ja-Hira'],lon:m.lon,lat:m.lat,s:sn.s,snapDist:sn.d,stationNodeDist:bd});
  }
  stations.sort((a,b)=>a.s-b.s);
  console.log(outName,'ways',ways.length,'points',coords.length,'length km',(total/1000).toFixed(2),'closure m',dist(coords[0],coords[coords.length-1]).toFixed(0),'stations',stations.length);
  for(const s of stations) console.log(' ',s.code,s.nameEn,(s.s/1000).toFixed(2)+'km');
  fs.writeFileSync(`public/data/${outName}.json`, JSON.stringify({
    line:{name:'山手線',nameEn:'Yamanote Line',ref:'JY',operator:'JR East',direction:r.tags['name:en'],from:r.tags.from,to:r.tags.to,gauge_mm:1067,voltage:1500,atc:'D-ATC',lengthM:total,source:'© OpenStreetMap contributors (ODbL), relation '+r.id},
    origin:{lon:coords[0][0],lat:coords[0][1]}, track:coords, stations}));
}
build(rel.elements.find(e=>e.id===1972920),'yamanote_outer');
build(rel.elements.find(e=>e.id===1972960),'yamanote_inner');
