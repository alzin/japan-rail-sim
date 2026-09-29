import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Track, type RouteData } from './core/track';
import { LocalProjection } from './core/geo';
import { Game } from './core/game';
import { E235 } from './core/rollingStock';
import { World, type BuildingFootprint, type CorridorData } from './render/world';
import { TrainMesh } from './render/trainMesh';
import { Hud } from './ui/hud';
import { TrainAudio } from './ui/audio';

type CamMode = 'cab' | 'chase' | 'trackside' | 'orbit' | 'map';

async function loadJson<T>(url: string): Promise<T> { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); }
/** Resolve a file in public/ against the deploy base (`/` in dev, `/japan-rail-sim/` on GitHub Pages). */
const asset = (p: string) => import.meta.env.BASE_URL + p;

async function boot() {
  const loading = document.getElementById('loading')!; const btn = document.getElementById('start-btn') as HTMLButtonElement; btn.disabled = true;
  const [outerData, innerData] = await Promise.all([loadJson<RouteData>(asset('data/yamanote_outer.json')), loadJson<RouteData>(asset('data/yamanote_inner.json'))]);
  const proj = new LocalProjection(outerData.origin);
  const outer = new Track(outerData, proj); const inner = new Track(innerData, proj);
  loading.textContent = `Route loaded: ${(outer.length / 1000).toFixed(2)} km, ${outer.stations.length} stations · ${outerData.line.source}`;
  const sel = document.getElementById('start-station') as HTMLSelectElement;
  outer.stations.forEach((s, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = `${s.code} ${s.name} ${s.nameEn}`; sel.appendChild(o); });
  sel.value = String(outer.stations.findIndex(s => s.code === 'JY25'));
  btn.disabled = false;
  btn.onclick = () => { const si = Number(sel.value); const tm = Number((document.getElementById('start-time') as HTMLSelectElement).value); document.getElementById('start')!.remove(); start(outer, inner, proj, si, tm); };
}

function start(outer: Track, inner: Track, proj: LocalProjection, startIndex: number, startClock: number) {
  const canvas = document.getElementById('gl') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.75; renderer.outputColorSpace = THREE.SRGBColorSpace;
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 6000);
  const world = new World(outer, inner, proj);
  const game = new Game(outer, inner, E235, startIndex, startClock);
  const hud = new Hud(game, document.getElementById('hud')!);
  const audio = new TrainAudio();
  const player = new TrainMesh(E235, outer, true); world.scene.add(player.group);
  (window as any).__sim = { game, player, world, camera, outer, inner };
  const aiMeshes = game.ai.map(t => { const m = new TrainMesh(E235, t.loop === 'outer' ? outer : inner, false, 'low'); world.scene.add(m.group); return m; });
  const aiOdo = game.ai.map(() => 0);
  const composer = world.createComposer(renderer, camera);
  loadJson<BuildingFootprint[]>(asset('data/buildings.json')).then(b => { const n = world.addBuildings(b); console.log(`buildings: ${n}`); }).catch(() => console.warn('buildings.json not available yet — run npm run data:buildings'));
  loadJson<CorridorData>(asset('data/corridor.json')).then(d => { world.addCorridor(d); console.log(`corridor: ${d.rails?.length ?? 0} rails, ${d.roads?.length ?? 0} roads`); }).catch(() => console.warn('corridor.json not available yet — run npm run data:corridor'));

  const credit = document.createElement('div'); credit.id = 'credit'; credit.textContent = 'Map data © OpenStreetMap contributors (ODbL) · Vehicle data: JR East E235 public specifications'; document.body.appendChild(credit);

  // ---- cameras ----
  let camMode: CamMode = 'cab'; document.body.classList.add('cab');
  const orbit = new OrbitControls(camera, renderer.domElement); orbit.enabled = false; orbit.enableDamping = true;
  let tracksideS = 0; const camTmp = new THREE.Vector3(); const smp = outer.sample(0);
  const setCam = (m: CamMode) => { camMode = m; document.body.classList.toggle('cab', m === 'cab'); orbit.enabled = m === 'orbit'; if (m === 'trackside') tracksideS = game.train.s + 250; if (m === 'orbit') { outer.sample(game.train.s, smp); orbit.target.copy(smp.pos); camera.position.copy(smp.pos).add(new THREE.Vector3(60, 40, 60)); } };

  // ---- input: one-handle master controller ----
  const keys = new Set<string>();
  addEventListener('keydown', e => {
    if (e.repeat) return; keys.add(e.code); audio.start();
    const t = game.train;
    switch (e.code) {
      case 'ArrowUp': case 'KeyW': if (!t.ebLatched) t.setNotch(t.notch === -9 ? -8 : t.notch + 1); break;
      case 'ArrowDown': case 'KeyS': t.setNotch(t.notch <= -8 ? -9 : t.notch - 1); break;
      case 'Space': t.setNotch(-9); e.preventDefault(); break;
      case 'KeyN': t.setNotch(0); break;
      case 'Enter': game.setDoors(game.doors === 'closed'); if (game.doors === 'opening') audio.doorChime(); if (game.doors === 'closing') { audio.departureBell(); setTimeout(() => audio.doorChime(), 1200); } break;
      case 'KeyT': game.atc.tascEnabled = !game.atc.tascEnabled; game.flash(`TASC ${game.atc.tascEnabled ? '入 ON' : '切 OFF'}`, 2); break;
      case 'KeyH': audio.horn(); break;
      case 'KeyP': game.paused = !game.paused; game.flash(game.paused ? '一時停止 PAUSED' : '', 1); break;
      case 'KeyF': game.timeScale = game.timeScale === 1 ? 4 : 1; game.flash(`時間 ×${game.timeScale}`, 2); break;
      case 'Digit1': setCam('cab'); break; case 'Digit2': setCam('chase'); break; case 'Digit3': setCam('trackside'); break; case 'Digit4': setCam('orbit'); break; case 'Digit5': setCam('map'); break;
      case 'Slash': hud.toggleHelp(); break;
    }
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); });
  // touch / mouse wheel on speedo area: wheel = notch
  addEventListener('wheel', e => { const t = game.train; if (e.deltaY < 0) { if (!t.ebLatched) t.setNotch(t.notch === -9 ? -8 : t.notch + 1); } else t.setNotch(t.notch <= -8 ? -9 : t.notch - 1); }, { passive: true });

  let lastAtc = false; let doorAmt = 1;
  game.onDoors = st => { if (st === 'open') audio.stopChime(); };

  // ---- main loop: fixed 240 Hz physics, variable render ----
  const FIXED = 1 / 240; let acc = 0; let last = performance.now(); let sway = 0; let swayV = 0;
  const cabOffset = new THREE.Vector3(); const lookDir = new THREE.Vector3();
  function frame(now: number) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    tick(dt, now);
  }
  function tick(dt: number, now: number) {
    acc += dt;
    while (acc >= FIXED) { game.step(FIXED); acc -= FIXED; }
    const t = game.train;
    // body sway (lateral spring) driven by curvature change & speed
    const target = outer.curvatureAt(t.s) * t.v * t.v * 0.6; swayV += ((target - sway) * 40 - swayV * 6) * dt; sway += swayV * dt;
    player.update(outer, t.s, sway);
    player.setNotch(t.notch); player.setWheelRotation(t.odometer); player.setDoorSide(game.doorSide);
    doorAmt += ((game.doors === 'open' || game.doors === 'opening') ? 1 - doorAmt : -doorAmt) * Math.min(1, dt * 1.5); player.setDoors(doorAmt);
    game.ai.forEach((a, i) => { aiOdo[i] += a.v * dt * game.timeScale; aiMeshes[i].update(a.loop === 'outer' ? outer : inner, a.s); aiMeshes[i].setWheelRotation(aiOdo[i]); });
    if (game.atc.state.braking && !lastAtc) audio.atcBell(); lastAtc = game.atc.state.braking;
    audio.update(t.v * 3.6, Math.max(0, t.tractionForce / t.maxTraction), t.brakeForce / (t.massKg * 4.2 / 3.6), dt, t.regenForce / (t.massKg * 3.0 / 3.6), outer.curvatureAt(t.s));
    world.setTimeOfDay(game.clock / 3600);

    updateCamera(dt, now);
    world.update(camera.position);
    hud.update();
    composer.render();
  }
  const carFwd = new THREE.Vector3(); const carUp = new THREE.Vector3();
  function updateCamera(dt: number, now: number) {
    const t = game.train;
    if (camMode === 'cab') {
      // the driver's head is fixed to the cab: follow the leading car's own frame (so cant, sway and pitch are felt)
      player.cabAnchor.getWorldPosition(camera.position);
      const car0 = player.cars[0]; carFwd.set(1, 0, 0).applyQuaternion(car0.quaternion); carUp.set(0, 1, 0).applyQuaternion(car0.quaternion);
      // vibration: track roughness grows with speed, plus longitudinal jerk felt as a nod
      const vib = (Math.sin(now * 0.021) * 0.35 + Math.sin(now * 0.0137) * 0.65) * 0.006 * Math.min(1, t.v / 20);
      camera.position.addScaledVector(carUp, vib).addScaledVector(carFwd, t.a * -0.03);
      lookDir.copy(camera.position).addScaledVector(carFwd, 60).addScaledVector(carUp, -0.6);
      camera.up.copy(carUp); camera.lookAt(lookDir);
    } else if (camMode === 'chase') {
      camera.up.set(0, 1, 0);
      outer.sample(t.s - 42, smp); camTmp.copy(smp.pos).addScaledVector(smp.left, 7).setY(smp.pos.y + 9);
      camera.position.lerp(camTmp, 1 - Math.exp(-dt * 4)); outer.sample(t.s - 6, smp); camera.lookAt(smp.pos.x, smp.pos.y + 2.5, smp.pos.z);
    } else if (camMode === 'trackside') {
      camera.up.set(0, 1, 0);
      if (outer.distanceForward(t.s, tracksideS) > outer.length - 120 || outer.distanceForward(t.s, tracksideS) < 2) tracksideS = t.s + 260;
      outer.sample(tracksideS, smp); camera.position.copy(smp.pos).addScaledVector(smp.left, -9).setY(smp.pos.y + 3.5);
      outer.sample(t.s - 40, smp); camera.lookAt(smp.pos.x, smp.pos.y + 2, smp.pos.z);
    } else if (camMode === 'orbit') { camera.up.set(0, 1, 0); orbit.update(); }
    else { camera.up.set(0, 1, 0); outer.sample(t.s, smp); camera.position.set(smp.pos.x, 2600, smp.pos.z + 1); camera.lookAt(smp.pos); }
    { const fog = world.scene.fog as THREE.Fog; fog.far = camMode === 'map' ? 20000 : 3200; fog.near = camMode === 'map' ? 15000 : 600; }
    cabOffset.set(0, 0, 0);
  }
  // debug/verification hook: render one frame from a given camera mode and return it as a JPEG data URL
  (window as any).__sim.snapshot = (mode: CamMode, w = 1280, h = 720) => {
    setCam(mode); renderer.setSize(w, h); composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
    const wasPaused = game.paused; game.paused = true;
    for (let i = 0; i < 30; i++) tick(1 / 30, performance.now() + i * 33);
    game.paused = wasPaused; const url = renderer.domElement.toDataURL('image/jpeg', 0.85);
    renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    return url;
  };
  requestAnimationFrame(frame);
}

boot().catch(e => { console.error(e); document.getElementById('loading')!.textContent = 'Failed to load route data: ' + e.message; });
