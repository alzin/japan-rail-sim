// Add real ground elevation (GSI 国土地理院 DEM tiles) to every track point and station of the Yamanote route files.
// Source: https://cyberjapandata.gsi.go.jp/xyz/dem5a_png/{z}/{x}/{y}.png (5 m DEM, z=15), fallback dem10b_png.
// Track point becomes [lon, lat, structure, maxspeed, groundEle]; stations get "groundEle".
// No npm dependencies: minimal PNG decoder built on node:zlib.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const Z = 15;
const LAYERS = ['dem5a_png', 'dem10b_png'];
const BASE = 'https://cyberjapandata.gsi.go.jp/xyz';
const CACHE_DIR = 'scripts/.cache/dem';
const UA = 'japan-rail-sim/0.1';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------- minimal PNG decoder (8-bit, non-interlaced, filters 0-4, colour types 0/2/3/4/6) ----------------
function decodePNG(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) throw new Error('not a PNG');
  let off = 8, width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0, plte = null;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off); const type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len); off += 12 + len;
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; interlace = data[12]; }
    else if (type === 'PLTE') plte = Buffer.from(data);
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  if (bitDepth !== 8) throw new Error('unsupported bit depth ' + bitDepth);
  if (interlace !== 0) throw new Error('interlaced PNG not supported');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error('unsupported colour type ' + colorType);
  const bpp = channels, stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length < height * (stride + 1)) throw new Error('short IDAT');
  const out = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); };
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]; const src = y * (stride + 1) + 1; const cur = y * stride; const prev = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[src + x];
      const a = x >= bpp ? out[cur + x - bpp] : 0;
      const b = y > 0 ? out[prev + x] : 0;
      const c = (x >= bpp && y > 0) ? out[prev + x - bpp] : 0;
      let r;
      switch (f) {
        case 0: r = v; break;
        case 1: r = v + a; break;
        case 2: r = v + b; break;
        case 3: r = v + ((a + b) >> 1); break;
        case 4: r = v + paeth(a, b, c); break;
        default: throw new Error('bad filter ' + f + ' on row ' + y);
      }
      out[cur + x] = r & 255;
    }
  }
  return { width, height, channels, colorType, plte, data: out };
}
function pixelRGB(img, x, y) {
  const i = (y * img.width + x) * img.channels;
  if (img.colorType === 3) { const p = img.data[i] * 3; return [img.plte[p], img.plte[p + 1], img.plte[p + 2]]; }
  if (img.channels === 1 || img.channels === 2) { const g = img.data[i]; return [g, g, g]; }
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}
// GSI elevation PNG encoding
function decodeElevation(r, g, b) {
  const x = r * 65536 + g * 256 + b;
  if (x < 2 ** 23) return x * 0.01;
  if (x === 2 ** 23) return NaN;
  return (x - 2 ** 24) * 0.01;
}

// ---------------- tiles ----------------
const toTile = (lon, lat, z) => {
  const n = 2 ** z;
  const xf = (lon + 180) / 360 * n;
  const latR = lat * Math.PI / 180;
  const yf = (1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2 * n;
  return { x: Math.floor(xf), y: Math.floor(yf), px: Math.min(255, Math.floor((xf - Math.floor(xf)) * 256)), py: Math.min(255, Math.floor((yf - Math.floor(yf)) * 256)) };
};
const mem = new Map(); // key -> decoded image, or null when the tile does not exist (404)
let netFetches = 0, diskHits = 0;
async function getTile(layer, z, x, y) {
  const key = `${layer}/${z}/${x}/${y}`;
  if (mem.has(key)) return mem.get(key);
  const file = path.join(CACHE_DIR, layer, String(z), String(x), `${y}.png`);
  const miss = file + '.404';
  let img = null;
  if (fs.existsSync(miss)) { diskHits++; mem.set(key, null); return null; }
  if (fs.existsSync(file)) { diskHits++; img = decodePNG(fs.readFileSync(file)); mem.set(key, img); return img; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch(`${BASE}/${layer}/${z}/${x}/${y}.png`, { headers: { 'User-Agent': UA } });
      netFetches++;
      if (r.status === 404) { fs.writeFileSync(miss, ''); mem.set(key, null); return null; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      img = decodePNG(buf);
      fs.writeFileSync(file, buf);
      mem.set(key, img);
      await sleep(60);
      return img;
    } catch (e) { console.log(`tile ${key} attempt ${attempt + 1} failed: ${e.message}`); await sleep(1500 * (attempt + 1)); }
  }
  throw new Error('could not fetch tile ' + key);
}
const layerUsed = { dem5a_png: 0, dem10b_png: 0, none: 0 };
async function elevationAt(lon, lat) {
  const t = toTile(lon, lat, Z);
  for (const layer of LAYERS) {
    const img = await getTile(layer, Z, t.x, t.y);
    if (!img) continue;
    const [r, g, b] = pixelRGB(img, t.px, t.py);
    const h = decodeElevation(r, g, b);
    if (Number.isFinite(h)) { layerUsed[layer]++; return h; }
  }
  layerUsed.none++;
  return NaN;
}

// ---------------- process route files ----------------
const round2 = v => Math.round(v * 100) / 100;
async function processRoute(file) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  const eles = [];
  for (let i = 0; i < d.track.length; i++) {
    const p = d.track[i];
    eles.push(await elevationAt(p[0], p[1]));
    if ((i + 1) % 100 === 0) console.log(`${path.basename(file)}: ${i + 1}/${d.track.length} points`);
  }
  // fill any invalid samples from the nearest valid neighbours along the loop
  const n = eles.length; let filled = 0;
  for (let i = 0; i < n; i++) {
    if (Number.isFinite(eles[i])) continue;
    let lo = -1, hi = -1;
    for (let k = 1; k < n; k++) { const j = (i - k + n) % n; if (Number.isFinite(eles[j])) { lo = j; break; } }
    for (let k = 1; k < n; k++) { const j = (i + k) % n; if (Number.isFinite(eles[j])) { hi = j; break; } }
    if (lo < 0 && hi < 0) throw new Error('no valid elevation at all');
    eles[i] = lo < 0 ? eles[hi] : hi < 0 ? eles[lo] : (eles[lo] + eles[hi]) / 2; filled++;
  }
  d.track = d.track.map((p, i) => [p[0], p[1], p[2], p[3], round2(eles[i])]);
  for (const st of d.stations) {
    let h = await elevationAt(st.lon, st.lat);
    if (!Number.isFinite(h)) { // nearest track point
      let best = 0, bd = Infinity; for (let i = 0; i < n; i++) { const dd = Math.hypot(d.track[i][0] - st.lon, d.track[i][1] - st.lat); if (dd < bd) { bd = dd; best = i; } }
      h = eles[best];
    }
    st.groundEle = round2(h);
  }
  d.elevationSource = `GSI (国土地理院) DEM tiles dem5a_png (fallback dem10b_png), z=${Z}, nearest pixel; https://maps.gsi.go.jp/development/ichiran.html`;
  fs.writeFileSync(file, JSON.stringify(d));
  const min = Math.min(...eles), max = Math.max(...eles), mean = eles.reduce((a, b) => a + b, 0) / n;
  console.log(`${path.basename(file)}: ${n} points, ground elevation min ${min.toFixed(2)} m, max ${max.toFixed(2)} m, mean ${mean.toFixed(2)} m, filled ${filled}`);
  if (min < 0 || max > 60) console.warn('  WARNING: elevation outside expected Tokyo Yamanote range (about 3 m to 40 m)');
  for (const st of d.stations) console.log(`  ${st.code} ${st.nameEn} ${st.groundEle.toFixed(1)} m`);
  return { min, max, mean };
}

const files = ['public/data/yamanote_outer.json', 'public/data/yamanote_inner.json'];
for (const f of files) await processRoute(f);
console.log('tiles fetched from network', netFetches, 'from disk cache', diskHits, 'layer use', layerUsed);
