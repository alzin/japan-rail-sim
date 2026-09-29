// Fetch OSM building footprints within 150 m of the Yamanote loop in ~500 m pieces (resumable).
import fs from 'node:fs';
const route = JSON.parse(fs.readFileSync('public/data/yamanote_outer.json','utf8'));
const t = route.track;
const R=6371000, toRad=d=>d*Math.PI/180;
const dist=(a,b)=>{const dLat=toRad(b[1]-a[1]),dLon=toRad(b[0]-a[0]);const x=dLon*Math.cos(toRad((a[1]+b[1])/2));return R*Math.hypot(x,dLat);};
const cum=[0]; for(let i=1;i<t.length;i++) cum.push(cum[i-1]+dist(t[i-1],t[i]));
const total=cum[cum.length-1]; const PIECE=500;
const progressFile='public/data/buildings.progress.json';
const prog = fs.existsSync(progressFile) ? JSON.parse(fs.readFileSync(progressFile,'utf8')) : {done:[], ids:[]};
const seen=new Set(prog.ids);
const out = fs.existsSync('public/data/buildings.raw.json') ? JSON.parse(fs.readFileSync('public/data/buildings.raw.json','utf8')) : [];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const pieces = Math.ceil(total/PIECE);
for (let k=0;k<pieces;k++){
  if (prog.done.includes(k)) continue;
  const s0=k*PIECE, s1=(k+1)*PIECE;
  const seg=t.filter((_,i)=>cum[i]>=s0-60&&cum[i]<=s1+60); if(!seg.length){ prog.done.push(k); continue; }
  const dLat=150/111320, dLon=150/(111320*Math.cos(seg[0][1]*Math.PI/180));
  const south=Math.min(...seg.map(p=>p[1]))-dLat, north=Math.max(...seg.map(p=>p[1]))+dLat, west=Math.min(...seg.map(p=>p[0]))-dLon, east=Math.max(...seg.map(p=>p[0]))+dLon;
  const q=`[out:json][timeout:60];way["building"](${south.toFixed(6)},${west.toFixed(6)},${north.toFixed(6)},${east.toFixed(6)});out tags geom;`;
  let ok=false;
  for (let attempt=0;attempt<4&&!ok;attempt++){
    try{
      const ac=new AbortController(); const to=setTimeout(()=>ac.abort(),100000);
      const MIRRORS=['https://maps.mail.ru/osm/tools/overpass/api/interpreter','https://overpass-api.de/api/interpreter','https://maps.mail.ru/osm/tools/overpass/api/interpreter']; const r=await fetch(MIRRORS[attempt%MIRRORS.length],{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','User-Agent':'japan-rail-sim/0.1 (github: japan-rail-sim)'},body:'data='+encodeURIComponent(q),signal:ac.signal});
      clearTimeout(to);
      if(r.status===429||r.status===504){console.log(k,'status',r.status,'waiting'); await sleep(20000+attempt*10000); continue;}
      if(!r.ok){console.log(k,'status',r.status); await sleep(5000); continue;}
      const j=await r.json();
      let n=0; for(const w of j.elements){ if(seen.has(w.id)) continue; seen.add(w.id); const tg=w.tags||{}; let h=parseFloat(tg.height)||(parseFloat(tg['building:levels'])||0)*3.2||0; if(!h) h=6+((w.id%7)); out.push({h:Math.round(h*10)/10,p:w.geometry.map(g=>[+g.lon.toFixed(6),+g.lat.toFixed(6)])}); n++; }
      console.log(`piece ${k+1}/${pieces} +${n} total ${out.length}`); ok=true;
      prog.done.push(k); prog.ids=[...seen];
      fs.writeFileSync('public/data/buildings.raw.json',JSON.stringify(out)); fs.writeFileSync(progressFile,JSON.stringify(prog));
    }catch(e){console.log(k,'err',e.message); await sleep(8000);}
  }
  await sleep(1200);
}
fs.writeFileSync('public/data/buildings.json',JSON.stringify(out));
console.log('done buildings',out.length,'pieces done',prog.done.length,'/',pieces);
