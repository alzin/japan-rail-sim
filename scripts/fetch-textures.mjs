// Download CC0 PBR textures + one urban HDRI from Poly Haven (https://polyhaven.com, CC0 1.0).
// Usage: node scripts/fetch-textures.mjs            -> public/textures/<slot>_{diff,nor,rough}.jpg, sky.hdr, CREDITS.md
// Each slot lists candidate asset ids in preference order; the first one that downloads completely is used.
import fs from 'node:fs';
import path from 'node:path';

const API = 'https://api.polyhaven.com';
const UA = { 'User-Agent': 'japan-rail-sim/0.1' };
const OUT = 'public/textures';
const RES = '1k';

const SLOTS = {
  ballast:  ['gravel_floor_02', 'gravel', 'gravel_floor', 'rocky_gravel'],
  concrete: ['concrete_layers_02', 'concrete_panels', 'concrete_floor_02', 'concrete'],
  asphalt:  ['aerial_asphalt_01', 'asphalt_02', 'asphalt_04', 'asphalt_01'],
  paving:   ['concrete_pavement', 'checkered_pavement_tiles', 'brick_pavement_02', 'cobblestone_floor_09'],
  metal:    ['rusty_metal_02', 'rusty_metal', 'rust_coarse_01', 'metal_plate'],
  facade:   ['brick_wall_02', 'brick_wall_001', 'blue_plaster_weathered', 'brick_wall_08'],
};
const HDRIS = ['urban_street_01', 'potsdamer_platz', 'canary_wharf', 'wide_street_01', 'urban_street_04'];

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJson(url) {
  for (let a = 0; a < 3; a++) {
    try { const r = await fetch(url, { headers: UA }); if (r.ok) return await r.json(); console.log('  ', url, r.status); }
    catch (e) { console.log('  ', url, e.message); }
    await sleep(1500 * (a + 1));
  }
  throw new Error('failed ' + url);
}

async function download(url, dest, expectedSize) {
  if (fs.existsSync(dest) && (!expectedSize || fs.statSync(dest).size === expectedSize)) { console.log('   cached', path.basename(dest)); return true; }
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) { console.log('  ', url, r.status); await sleep(1500 * (a + 1)); continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (expectedSize && buf.length !== expectedSize) { console.log('   size mismatch', buf.length, expectedSize); continue; }
      fs.writeFileSync(dest, buf); console.log('   saved', path.basename(dest), (buf.length / 1024).toFixed(0), 'kB'); return true;
    } catch (e) { console.log('  ', url, e.message); await sleep(1500 * (a + 1)); }
  }
  return false;
}

function pickMap(files, keys) {
  for (const k of keys) { const f = files[k]?.[RES]?.jpg; if (f?.url) return f; }
  return null;
}

async function fetchTexture(slot, ids, credits) {
  for (const id of ids) {
    console.log(`[${slot}] trying ${id}`);
    let files, info;
    try { files = await getJson(`${API}/files/${id}`); info = await getJson(`${API}/info/${id}`); } catch { continue; }
    const diff = pickMap(files, ['Diffuse', 'diff', 'Color', 'diffuse']);
    const nor = pickMap(files, ['nor_gl', 'nor_dx', 'Normal']);
    let rough = pickMap(files, ['Rough', 'roughness']);
    let roughIsArm = false;
    if (!rough) { rough = pickMap(files, ['arm']); roughIsArm = !!rough; }
    if (!diff || !nor || !rough) { console.log('   missing maps', !!diff, !!nor, !!rough); continue; }
    const ok = (await download(diff.url, `${OUT}/${slot}_diff.jpg`, diff.size))
      && (await download(nor.url, `${OUT}/${slot}_nor.jpg`, nor.size))
      && (await download(rough.url, `${OUT}/${slot}_rough.jpg`, rough.size));
    if (!ok) continue;
    credits.push({ slot, id, name: info?.name ?? id, authors: Object.keys(info?.authors ?? {}), kind: 'texture', note: roughIsArm ? 'roughness taken from ARM (G channel)' : '' });
    fs.writeFileSync(`${OUT}/${slot}.json`, JSON.stringify({ id, res: RES, roughIsArm }));
    return true;
  }
  console.log(`[${slot}] FAILED all candidates`);
  return false;
}

async function fetchHdri(ids, credits) {
  for (const id of ids) {
    console.log(`[hdri] trying ${id}`);
    let files, info;
    try { files = await getJson(`${API}/files/${id}`); info = await getJson(`${API}/info/${id}`); } catch { continue; }
    const f = files.hdri?.[RES]?.hdr; if (!f?.url) { console.log('   no 1k hdr'); continue; }
    if (!(await download(f.url, `${OUT}/sky.hdr`, f.size))) continue;
    credits.push({ slot: 'sky', id, name: info?.name ?? id, authors: Object.keys(info?.authors ?? {}), kind: 'hdri', note: '' });
    return true;
  }
  console.log('[hdri] FAILED all candidates');
  return false;
}

fs.mkdirSync(OUT, { recursive: true });
const credits = [];
for (const [slot, ids] of Object.entries(SLOTS)) await fetchTexture(slot, ids, credits);
await fetchHdri(HDRIS, credits);

const md = ['# Texture credits', '', 'All assets below are from [Poly Haven](https://polyhaven.com) and released under **CC0 1.0 Universal** (public domain).', 'Downloaded at 1k resolution by `scripts/fetch-textures.mjs`.', '', '| Slot (files) | Poly Haven asset | Author(s) | Licence |', '|---|---|---|---|'];
for (const c of credits) {
  const files = c.kind === 'hdri' ? 'sky.hdr' : `${c.slot}_diff.jpg, ${c.slot}_nor.jpg, ${c.slot}_rough.jpg`;
  md.push(`| ${c.slot} (${files}) | [${c.name}](https://polyhaven.com/a/${c.id}) | ${c.authors.join(', ')} | CC0${c.note ? ' — ' + c.note : ''} |`);
}
md.push('', 'Map data used elsewhere in the project: © OpenStreetMap contributors, ODbL.');
fs.writeFileSync(`${OUT}/CREDITS.md`, md.join('\n') + '\n');
console.log('\nCREDITS.md written;', credits.length, 'assets.');
