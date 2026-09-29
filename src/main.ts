import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Track, type RouteData } from './core/track';
import { LocalProjection } from './core/geo';
import { Game } from './core/game';
import { E235 } from './core/rollingStock';
import { fmtClock } from './core/schedule';
import { World, type BuildingFootprint, type CorridorData } from './render/world';
import { TrainMesh } from './render/trainMesh';
import { Hud } from './ui/hud';
import { TrainAudio } from './ui/audio';
import { Shell, type CamMode, type Quality, type ViewActions } from './ui/shell';
import { RouteMap } from './ui/routeMap';
import { PerformanceMonitor } from './ui/performance';
import { serviceTarget } from './ui/serviceTarget';

async function loadJson<T>(url: string): Promise<T> { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); }
const asset = (p: string) => import.meta.env.BASE_URL + p;
const yieldUi = () => new Promise<void>(resolve => setTimeout(resolve, 0));

async function boot() {
  const loading = document.getElementById('loading')!, btn = document.getElementById('start-btn') as HTMLButtonElement;
  btn.disabled = true;
  const [outerData, innerData] = await Promise.all([loadJson<RouteData>(asset('data/yamanote_outer.json')), loadJson<RouteData>(asset('data/yamanote_inner.json'))]);
  const proj = new LocalProjection(outerData.origin), outer = new Track(outerData, proj), inner = new Track(innerData, proj);
  loading.textContent = `${(outer.length / 1000).toFixed(2)} km · ${outer.stations.length} stations · Ready`;
  const sel = document.getElementById('start-station') as HTMLSelectElement;
  outer.stations.forEach((s, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = `${s.code} ${s.name} ${s.nameEn}`; sel.append(o); });
  sel.value = String(outer.stations.findIndex(s => s.code === 'JY25')); btn.disabled = false;
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = 'Preparing the railway…'; loading.textContent = 'Building track and stations';
    const audio = new TrainAudio(); audio.start(); audio.setVolume(.6);
    try {
      await yieldUi();
      await start(outer, inner, proj, Number(sel.value), Number((document.getElementById('start-time') as HTMLSelectElement).value), (document.getElementById('start-mode') as HTMLSelectElement).value === 'observer', (document.getElementById('start-quality') as HTMLSelectElement).value as Quality, audio, loading);
      document.getElementById('start')!.remove();
    } catch (err) { audio.setPaused(true); console.error(err); loading.textContent = `Unable to start: ${err instanceof Error ? err.message : err}. Reload to retry.`; btn.textContent = 'Reload to retry'; btn.disabled = false; btn.onclick = () => location.reload(); }
  };
}

async function start(outer: Track, inner: Track, proj: LocalProjection, startIndex: number, startClock: number, observer: boolean, initialQuality: Quality, audio: TrainAudio, loading: HTMLElement) {
  const canvas = document.getElementById('gl') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .86; renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.info.autoReset = false;
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, .15, 6000);
  const world = new World(outer, inner, proj), game = new Game(outer, inner, E235, startIndex, startClock);
  game.autoDrive = observer;
  const hud = new Hud(game, document.getElementById('hud')!);
  const player = new TrainMesh(E235, outer, true); world.scene.add(player.group);
  const aiMeshes: TrainMesh[] = [];
  // Yield while constructing traffic, so loading feedback remains responsive.
  for (let i = 0; i < game.ai.length; i++) {
    const train = game.ai[i], mesh = new TrainMesh(E235, train.loop === 'outer' ? outer : inner, true, 'low'); world.scene.add(mesh.group); aiMeshes.push(mesh);
    if (i % 3 === 2) { loading.textContent = `Preparing services · ${i + 1}/${game.ai.length}`; await yieldUi(); }
  }
  loading.textContent = 'Loading city and trackside scenery';
  const scenery = await Promise.allSettled([loadJson<BuildingFootprint[]>(asset('data/buildings.json')), loadJson<CorridorData>(asset('data/corridor.json'))]);
  if (scenery[0].status === 'fulfilled') world.addBuildings(scenery[0].value); else console.warn('Building layer unavailable', scenery[0].reason);
  await yieldUi();
  if (scenery[1].status === 'fulfilled') world.addCorridor(scenery[1].value); else console.warn('Corridor layer unavailable', scenery[1].reason);
  const composer = world.createComposer(renderer, camera);
  const map = new RouteMap(game, outer);
  let camMode: CamMode = 'cab', quality = initialQuality, camFresh = true, contextLost = false;
  const orbit = new OrbitControls(camera, canvas); orbit.enableDamping = true; orbit.enabled = false; orbit.minDistance = 7; orbit.maxDistance = 800; orbit.maxPolarAngle = Math.PI * .485;
  const smp = outer.sample(0), aiSample = outer.sample(0), camTmp = new THREE.Vector3(), lookDir = new THREE.Vector3(), orbitAnchor = new THREE.Vector3(), orbitDelta = new THREE.Vector3();
  const carFwd = new THREE.Vector3(), carUp = new THREE.Vector3(), camQuat = new THREE.Quaternion();
  let tracksideS = game.train.s + 100;
  let shell: Shell, monitor: PerformanceMonitor;
  const resize = () => {
    const ratio = quality === 'high' ? Math.min(devicePixelRatio, 1.75) : quality === 'balanced' ? Math.min(devicePixelRatio, 1.25) : 1;
    renderer.setPixelRatio(ratio); renderer.setSize(innerWidth, innerHeight); composer.setPixelRatio(ratio); composer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  };
  const setCam = (mode: CamMode) => {
    camMode = mode; camFresh = true; document.body.classList.toggle('cab', mode === 'cab'); document.body.classList.toggle('map-view', mode === 'map');
    orbit.enabled = mode === 'orbit'; map.element.hidden = mode !== 'map'; shell?.setCamera(mode);
    if (mode === 'trackside') tracksideS = game.train.s + 100;
    if (mode === 'orbit') {
      outer.sample(game.train.s - 50, smp); orbitAnchor.copy(smp.pos); orbit.target.copy(smp.pos).add(new THREE.Vector3(0, 2, 0)); camera.position.copy(smp.pos).addScaledVector(smp.left, 16).addScaledVector(smp.tan, 80).add(new THREE.Vector3(0, 8, 0)); orbit.update();
    }
  };
  const manual = () => { if (game.autoDrive) { game.autoDrive = false; shell.setObserver(false); } audio.start(); };
  const actions: ViewActions = {
    camera: setCam,
    observer: enabled => { audio.start(); game.autoDrive = enabled; shell.setObserver(enabled); setCam(enabled ? 'chase' : 'cab'); game.flash(enabled ? (game.train.ebLatched ? 'Emergency brake is latched · select Drive, then N when stopped' : 'Automatic service · choose a camera and enjoy the journey') : 'Manual driving · you have control', 5); },
    pause: () => { game.paused = !game.paused; audio.setPaused(game.paused); },
    doors: () => { manual(); game.setDoors(game.doors === 'closed'); },
    notch: delta => { manual(); if (!game.train.ebLatched) game.train.setNotch(game.train.notch + delta); else game.flash('Select neutral after stopping to release the emergency brake'); },
    neutral: () => { manual(); game.train.setNotch(0); },
    emergency: () => { manual(); game.train.setNotch(-9); },
    recover: () => { if (game.recoverMissedStop()) { camFresh = true; setCam(camMode); } },
    tasc: () => { if (!game.autoDrive) game.atc.tascEnabled = !game.atc.tascEnabled; },
    time: () => { game.timeScale = game.timeScale === 1 ? 4 : 1; },
    fov: fov => { camera.fov = fov; camera.updateProjectionMatrix(); },
    quality: preset => { quality = preset; world.setQuality(preset); resize(); },
    volume: volume => { audio.start(); audio.setVolume(volume); },
    diagnostics: enabled => { monitor.enabled = enabled; },
  };
  shell = new Shell(game, actions, quality, observer); shell.setObserver(observer);
  monitor = new PerformanceMonitor(renderer, shell.diagnostics); world.setQuality(quality); resize();
  document.getElementById('inline-recover')!.onclick = actions.recover;
  const credit = document.createElement('div'); credit.id = 'credit'; credit.textContent = '© OpenStreetMap contributors · GSI Japan · Simulated service'; document.body.append(credit);
  addEventListener('resize', resize);
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Enter activates focused controls; Space always retains its emergency-brake meaning.
    if (e.target instanceof HTMLElement && (e.target.closest('input, select, textarea') || (e.code === 'Enter' && e.target.closest('button, summary')))) return;
    if (e.repeat && !['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown'].includes(e.code)) return;
    const commands: Record<string, () => void> = {
      ArrowUp: () => actions.notch(1), KeyW: () => actions.notch(1), ArrowDown: () => actions.notch(-1), KeyS: () => actions.notch(-1), Space: actions.emergency,
      KeyN: actions.neutral, Enter: actions.doors, KeyT: actions.tasc, KeyH: () => { audio.start(); audio.horn(); }, KeyP: actions.pause, KeyF: actions.time,
      KeyO: () => actions.observer(!game.autoDrive), KeyU: () => shell.toggleHidden(), Slash: () => hud.toggleHelp(),
      Digit1: () => setCam('cab'), Digit2: () => setCam('chase'), Digit3: () => setCam('trackside'), Digit4: () => setCam('orbit'), Digit5: () => setCam('map'),
    };
    if (commands[e.code]) { e.preventDefault(); commands[e.code](); }
  });
  // Never leave a running service uncontrolled while its tab is hidden.
  document.addEventListener('visibilitychange', () => { if (document.hidden) { game.paused = true; audio.setPaused(true); } });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); contextLost = true; game.paused = true; audio.setPaused(true); document.getElementById('recovery-overlay')!.hidden = false; });
  canvas.addEventListener('webglcontextrestored', () => { contextLost = false; monitor.reset(); document.getElementById('recovery-overlay')!.hidden = false; });
  document.getElementById('reload-renderer')!.onclick = () => location.reload();
  game.onDoors = state => { if (state === 'opening') audio.doorChime(); if (state === 'closing') { audio.departureBell(); audio.doorChime(); } };
  let lastAtc = false, doorAmt = 1, acc = 0, last = performance.now(), sway = 0, swayV = 0, uiAcc = 1;
  const FIXED = 1 / 240;
  const aiOdo = game.ai.map(() => 0), aiLast = game.ai.map(t => t.s), aiTick = game.ai.map(() => Infinity), aiDoors = game.ai.map(() => 0);
  const activity = { playerS: game.train.s, playerLength: game.train.lengthM, playerDoors: 1, playerStationIndex: startIndex, clock: game.clock, ai: game.ai.map(a => ({ s: a.s, lengthM: a.lengthM, loop: a.loop, stationIndex: -1, doors: 0 })) };
  const trainPos = new THREE.Vector3(), cameraRight = new THREE.Vector3(), sourceOffset = new THREE.Vector3();
  const trafficSounds = game.ai.map(() => ({distance: Infinity, lateral: 0, speedKmh: 0}));

  function updateCamera(dt: number) {
    const t = game.train;
    orbit.enabled = camMode === 'orbit' && !shell.menuOpen;
    if (camMode === 'cab') {
      player.cabAnchor.getWorldPosition(camera.position); player.cabAnchor.getWorldQuaternion(camQuat);
      carFwd.set(1, 0, 0).applyQuaternion(camQuat); carUp.set(0, 1, 0).applyQuaternion(camQuat);
      const clock = game.clock * 1000, vib = (Math.sin(clock * .021) * .35 + Math.sin(clock * .0137) * .65) * .004 * Math.min(1, t.v / 20);
      camera.position.addScaledVector(carUp, vib).addScaledVector(carFwd, t.a * -.025); lookDir.copy(camera.position).addScaledVector(carFwd, 60).addScaledVector(carUp, -4); camera.up.copy(carUp); camera.lookAt(lookDir);
    } else if (camMode === 'chase') {
      camera.up.set(0, 1, 0); outer.sample(t.s - 52, smp); camTmp.copy(smp.pos).addScaledVector(smp.left, 8).setY(smp.pos.y + 6);
      if (camFresh) camera.position.copy(camTmp); else camera.position.lerp(camTmp, 1 - Math.exp(-dt * 3));
      outer.sample(t.s - 12, smp); camera.lookAt(smp.pos.x, smp.pos.y + 2, smp.pos.z);
    } else if (camMode === 'trackside') {
      camera.up.set(0, 1, 0); const passed = outer.distanceForward(tracksideS, t.s);
      // Hold a shot until the entire consist has passed, rather than cutting at the nose.
      if (passed > t.lengthM + 65 && passed < outer.length / 2) tracksideS = t.s + 160;
      outer.sample(tracksideS, smp); camera.position.copy(smp.pos).addScaledVector(smp.left, -8).setY(smp.pos.y + 2.2);
      outer.sample(t.s - 45, smp); camera.lookAt(smp.pos.x, smp.pos.y + 1.9, smp.pos.z);
    } else if (camMode === 'orbit') {
      camera.up.set(0, 1, 0); outer.sample(t.s - 50, smp); orbitDelta.subVectors(smp.pos, orbitAnchor); camera.position.add(orbitDelta); orbit.target.add(orbitDelta); orbitAnchor.copy(smp.pos); orbit.update();
    } else {
      camera.up.set(0, 1, 0); outer.sample(t.s, smp); camera.position.set(smp.pos.x, smp.pos.y + 2400, smp.pos.z + 1); camera.lookAt(smp.pos);
    }
    const fog = world.scene.fog as THREE.Fog; fog.far = camMode === 'map' ? 15000 : quality === 'low' ? 1800 : 3200; fog.near = camMode === 'map' ? 10000 : 550; camFresh = false;
  }

  function tick(dt: number, now: number, simulate = true, frameMs = dt * 1000) {
    const cpuStart = performance.now();
    if (simulate && !game.paused) { acc += dt; while (acc >= FIXED) { game.step(FIXED); acc -= FIXED; } } else acc = 0;
    const t = game.train, motionDt = game.paused || !simulate ? 0 : dt * game.timeScale;
    if (motionDt) { const target = outer.curvatureAt(t.s) * t.v * t.v * .6; const stableDt = Math.min(motionDt, .05); swayV += ((target - sway) * 40 - swayV * 6) * stableDt; sway += swayV * stableDt; }
    player.update(outer, t.s, sway); player.setNotch(game.autoDrive ? t.appliedNotch : t.notch); player.setWheelRotation(t.odometer); player.setDoorSide(game.doorSide);
    const doorTarget = game.doors === 'open' || game.doors === 'opening' ? 1 : 0;
    doorAmt += (doorTarget - doorAmt) * Math.min(1, motionDt * 1.5); player.setDoors(doorAmt);
    updateCamera(dt);
    game.ai.forEach((a, i) => {
      const track = a.loop === 'outer' ? outer : inner, m = aiMeshes[i]; const delta = track.distanceForward(aiLast[i], a.s); if (delta < 100) aiOdo[i] += delta; aiLast[i] = a.s;
      track.sample(a.s - a.lengthM / 2, aiSample); const distance = aiSample.pos.distanceTo(camera.position);
      m.group.visible = distance < (camMode === 'map' ? 6000 : quality === 'low' ? 1500 : 2600);
      const near = distance < (quality === 'high' ? 500 : 350); m.setActiveDetail(near); aiTick[i] += dt;
      const doorTarget = a.dwellLeft > 0 ? Math.max(0, Math.min(1, (40 - a.dwellLeft) / 2.5, a.dwellLeft / 3)) : 0;
      aiDoors[i] += (doorTarget - aiDoors[i]) * Math.min(1, motionDt * 3);
      if (m.group.visible && (near || aiTick[i] > .16)) {
        m.update(track, a.s); m.setDoorSide(game.platformSide(a.nextStop, a.loop)); m.setDoors(aiDoors[i]); m.setWheelRotation(aiOdo[i]); aiTick[i] = 0;
      }
      Object.assign(activity.ai[i], { s: a.s, stationIndex: a.dwellLeft > 0 ? a.nextStop : -1, doors: aiDoors[i] });
    });
    Object.assign(activity, { playerS: t.s, playerDoors: doorAmt, playerStationIndex: game.atStation ? game.stoppedAtIndex : -1, clock: game.clock });
    world.setTimeOfDay(game.clock / 3600); world.updateActivity(motionDt, activity); world.update(camera.position);
    if (!game.paused && game.atc.state.braking && !lastAtc) audio.atcBell(); lastAtc = game.atc.state.braking;
    outer.sample(t.s - 45, smp); trainPos.copy(smp.pos); cameraRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    audio.setPerspective(camMode === 'cab', camera.position.distanceTo(trainPos), sourceOffset.subVectors(trainPos, camera.position).dot(cameraRight), game.atStation);
    game.ai.forEach((a, i) => { const track = a.loop === 'outer' ? outer : inner; track.sample(a.s - a.lengthM / 2, aiSample); sourceOffset.subVectors(aiSample.pos, camera.position); const voice = trafficSounds[i]; voice.distance = sourceOffset.length(); voice.lateral = sourceOffset.dot(cameraRight); voice.speedKmh = a.v * 3.6; });
    audio.updateTraffic([...trafficSounds].sort((a, b) => a.distance - b.distance).slice(0, 2), camMode === 'cab');
    audio.setPaused(game.paused); audio.update(t.v * 3.6, Math.max(0, t.tractionForce / t.maxTraction), t.brakeForce / (t.massKg * 4.2 / 3.6), motionDt, t.regenForce / (t.massKg * 3 / 3.6), outer.curvatureAt(t.s));
    uiAcc += dt;
    if (uiAcc >= .1) {
      const target = serviceTarget(game);
      hud.update(); shell.update(); map.update();
      player.updateInstruments({speedKmh: t.v * 3.6, limitKmh: game.atc.state.pattern, notch: t.appliedNotch, nextStation: target.station.nameEn, distanceM: target.distanceM, clock: fmtClock(game.clock)});
      uiAcc = 0;
    }
    renderer.info.reset(); monitor.begin(); composer.render(); monitor.end(frameMs, performance.now() - cpuStart, now);
  }
  setCam(observer ? 'chase' : 'cab');
  loading.textContent = 'Preparing lighting'; player.update(outer, game.train.s); updateCamera(0); world.setTimeOfDay(game.clock / 3600); world.update(camera.position);
  await yieldUi();
  // Compile the visible scene; distant services stay cheap and compile on demand.
  await renderer.compileAsync(world.scene, camera);
  (window as any).__sim = { game, player, world, camera, outer, inner, renderer, snapshot(mode: CamMode, w = 1280, h = 720) {
    const prevMode = camMode; setCam(mode); renderer.setSize(w, h); composer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); tick(0, performance.now(), false);
    const url = canvas.toDataURL('image/jpeg', .9); resize(); setCam(prevMode); return url;
  } };
  last = performance.now();
  function frame(now: number) { requestAnimationFrame(frame); if (contextLost) { last = now; return; } const frameMs = now - last, dt = Math.min(.1, frameMs / 1000); last = now; tick(dt, now, true, frameMs); }
  requestAnimationFrame(frame);
}
boot().catch(error => { console.error(error); document.getElementById('loading')!.textContent = 'Route data could not load: ' + error.message; });
