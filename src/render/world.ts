import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { Track } from '../core/track';
import type { LocalProjection } from '../core/geo';
import { TextureLibrary } from './world/textures';
import { GroundProfile, LoopPair } from './world/ground';
import { buildPermanentWay, buildStructures, classifyRuns, GAUGE, trackworkMaterials, type TrackworkMaterials } from './world/trackwork';
import { buildTerrain } from './world/terrain';
import { buildCatenary } from './world/catenary';
import { buildStations, stationMaterials } from './world/stations';
import { buildBuildings, facadeMaterials, type BuildingFootprint, type FacadeMaterials } from './world/buildings';
import { buildCorridor, type CorridorData } from './world/corridor';
import { StationActivity, type WorldActivityState } from './world/activity';
import { buildCorridorDetail } from './world/corridorDetail';
import { StreetTraffic } from './world/streetTraffic';
import type { StationMaterials } from './world/stations';

export type { BuildingFootprint } from './world/buildings';
export type { CorridorData } from './world/corridor';
export type { WorldActivityState } from './world/activity';

const SHADOW_HALF = 150; // metres of shadow coverage around the camera

/**
 * The 3D world: real Yamanote geometry rendered as JR East infrastructure — textured permanent way on both loops,
 * viaducts / embankments / cuttings / tunnels from structure tags and inferred ground, compound catenary on portal
 * gantries, detailed island platforms with platform doors, procedural building facades, surrounding corridor data,
 * physically based lighting with an HDRI environment, and a bloom + SMAA post chain.
 */
export class World {
  scene = new THREE.Scene();
  sun: THREE.DirectionalLight; sky: Sky; hemi: THREE.HemisphereLight;
  trackGroup = new THREE.Group(); sceneryGroup = new THREE.Group(); platformsGroup = new THREE.Group();
  /** Groups of the extra layers so callers can toggle them. */
  buildingsGroup = new THREE.Group(); corridorGroup = new THREE.Group();
  gauge = GAUGE;
  /** Inferred / DEM ground along the outer loop (also used for buildings and corridor heights). */
  readonly ground: GroundProfile;

  private tex = new TextureLibrary();
  private pairOI: LoopPair; private pairIO: LoopPair;
  private trackMats: TrackworkMaterials; private facade: FacadeMaterials;
  private wireMaterial: LineMaterial;
  private sunDir = new THREE.Vector3(-0.5, 0.7, -0.4).normalize();
  private renderer?: THREE.WebGLRenderer; private hdr?: THREE.DataTexture; private envTexture?: THREE.Texture;
  private lod: { obj: THREE.Object3D; center: THREE.Vector3; dist2: number; horizontal: boolean }[] = [];
  private lastRes = new THREE.Vector2();
  private activity: StationActivity; private streetTraffic?: StreetTraffic;
  private stationMats: StationMaterials;
  private focusPath: THREE.Vector3[] = [];
  private quality: 'high' | 'balanced' | 'low' = 'balanced';
  private bloom?: UnrealBloomPass; private smaa?: SMAAPass;
  private night = 0; private hours = 10;
  private nightBackground = new THREE.Color(0x07101c);

  constructor(public outer: Track, public inner: Track, public proj: LocalProjection) {
    // lighting
    this.scene.fog = new THREE.Fog(0xcfd8e3, 600, 3200);
    this.hemi = new THREE.HemisphereLight(0xdfe8ff, 0x6b6b5a, 0.7); this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff2dc, 2.2); this.sun.position.copy(this.sunDir).multiplyScalar(600);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera; sc.left = -SHADOW_HALF; sc.right = SHADOW_HALF; sc.top = SHADOW_HALF; sc.bottom = -SHADOW_HALF; sc.near = 1; sc.far = 1500; sc.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.06;
    this.scene.add(this.sun, this.sun.target);
    this.sky = new Sky(); this.sky.scale.setScalar(10000);
    const u = this.sky.material.uniforms; u.turbidity.value = 6; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.006; u.mieDirectionalG.value = 0.8;
    u.sunPosition.value.copy(this.sunDir); this.scene.add(this.sky);
    // the sky box is finite (±5 km): keep the viewer at its centre whatever camera renders it
    this.sky.onBeforeRender = (_r, _s, camera) => { this.sky.position.setFromMatrixPosition(camera.matrixWorld); this.sky.updateMatrixWorld(); };
    new HDRLoader().load(import.meta.env.BASE_URL + 'textures/sky.hdr', t => { this.hdr = t; this.applyEnvironment(); }, undefined, () => console.warn('sky.hdr not found — run node scripts/fetch-textures.mjs'));

    this.scene.add(this.trackGroup, this.sceneryGroup, this.platformsGroup, this.buildingsGroup, this.corridorGroup);
    this.activity = new StationActivity(this.scene);

    // geometry relations between the loops and the ground
    this.pairOI = new LoopPair(outer, inner); this.pairIO = new LoopPair(inner, outer);
    this.ground = new GroundProfile(outer); const groundInner = new GroundProfile(inner);
    const runsOuter = classifyRuns(outer, this.ground), runsInner = classifyRuns(inner, groundInner);

    this.trackMats = trackworkMaterials(this.tex);
    buildPermanentWay(outer, this.pairOI, this.trackMats, this.trackGroup);
    buildPermanentWay(inner, this.pairIO, this.trackMats, this.trackGroup);
    buildStructures(outer, this.pairOI, this.ground, runsOuter, this.trackMats, this.sceneryGroup, true);
    buildStructures(inner, this.pairIO, groundInner, runsInner, this.trackMats, this.sceneryGroup, false);
    buildTerrain(outer, this.pairOI, this.ground, runsOuter, this.tex, this.sceneryGroup);
    this.wireMaterial = buildCatenary(outer, inner, this.pairOI, this.pairIO, this.sceneryGroup).wireMaterial;
    this.stationMats = stationMaterials(this.tex);
    buildStations(outer, inner, this.pairOI, this.stationMats, this.platformsGroup, this.activity);
    buildCorridorDetail(outer, this.tex, this.sceneryGroup);
    const first = outer.stations.find(s => s.code === 'JY25'), next = outer.stations.find(s => s.code === 'JY24');
    if (first && next) for (let s = first.s - 150; s < first.s + outer.distanceForward(first.s, next.s) + 150; s += 80) this.focusPath.push(outer.sample(s).pos);
    this.facade = facadeMaterials(this.tex);
    this.collectLod();
    this.setTimeOfDay(10);
  }

  /** Extrude real building footprints ([lon, lat] rings with height) into textured blocks. Returns the count built. */
  addBuildings(list: BuildingFootprint[]): number {
    const n = buildBuildings(list, this.proj, this.ground, this.facade, this.buildingsGroup, this.focusPath);
    this.collectLod(); return n;
  }

  /** Surrounding railways, roads, water and parks from public/data/corridor.json. */
  addCorridor(data: CorridorData) {
    buildCorridor(data, this.proj, this.ground, [this.outer, this.inner], this.tex, this.trackMats, this.corridorGroup);
    this.streetTraffic = new StreetTraffic(data, this.proj, this.ground, this.focusPath, this.corridorGroup);
    this.streetTraffic.setNight(this.night); this.streetTraffic.setQuality(this.quality);
    this.collectLod();
  }

  /** Wires renderer-dependent setup (shadow map type, HDRI environment). Called by createComposer; usable on its own. */
  attachRenderer(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
    this.tex.maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.applyEnvironment();
    this.setQuality(this.quality); this.setTimeOfDay(this.hours);
  }

  /**
   * Bloom is evaluated in linear HDR before output tone mapping; quality can disable expensive passes.
   */
  createComposer(renderer: THREE.WebGLRenderer, camera: THREE.Camera): EffectComposer {
    this.attachRenderer(renderer);
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(this.scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.13, 0.25, 1.25);
    this.smaa = new SMAAPass();
    composer.addPass(this.bloom);
    composer.addPass(new OutputPass());
    composer.addPass(this.smaa);
    this.setQuality(this.quality);
    addEventListener('resize', () => composer.setSize(innerWidth, innerHeight));
    return composer;
  }

  /** Call once per frame: re-centres the shadow camera on the viewer and applies distance LOD to detail objects. */
  update(cameraPosition: THREE.Vector3) {
    this.sun.target.position.copy(cameraPosition);
    this.sun.position.copy(cameraPosition).addScaledVector(this.sunDir, 600);
    this.sun.target.updateMatrixWorld();
    for (const l of this.lod) {
      const dx = l.center.x - cameraPosition.x, dz = l.center.z - cameraPosition.z;
      const dy = l.horizontal ? 0 : l.center.y - cameraPosition.y;
      l.obj.visible = dx * dx + dy * dy + dz * dz < l.dist2;
    }
    this.activity.updateView(cameraPosition); this.streetTraffic?.updateView(cameraPosition);
    if (this.lastRes.x !== innerWidth || this.lastRes.y !== innerHeight) { this.lastRes.set(innerWidth, innerHeight); this.wireMaterial.resolution.set(innerWidth, innerHeight); }
  }

  setTimeOfDay(hours: number) {
    this.hours = hours;
    // sun elevation/azimuth from clock (Tokyo late September; approximate)
    const t = (hours - 6) / 12; const elev = Math.sin(Math.PI * Math.min(Math.max(t, 0), 1)) * 55 + (t < 0 || t > 1 ? -10 : 2);
    const az = 90 + 180 * t;
    const phi = THREE.MathUtils.degToRad(90 - elev), theta = THREE.MathUtils.degToRad(az);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
    const day = Math.max(0, Math.min(1, (elev + 5) / 20)); const dusk = Math.max(0, Math.min(1, (elev - 2) / 12));
    this.sun.intensity = 2.3 * day;
    this.sun.color.setHSL(0.09, 0.6, 0.72 + 0.28 * dusk);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 600);
    this.hemi.intensity = 0.09 + 0.71 * day;
    this.hemi.color.setHSL(0.62, 0.5, 0.55 + 0.35 * day);
    (this.scene.fog as THREE.Fog).color.setHSL(0.61, 0.28 - 0.1 * day, 0.035 + 0.765 * day);
    this.scene.environmentIntensity = 0.025 + 0.65 * day;
    const night = 1 - Math.max(0, Math.min(1, (elev + 2) / 8));
    this.night = night;
    if (this.bloom) this.bloom.enabled = this.quality === 'high' && night > 0.1;
    for (const m of this.facade.walls) m.emissiveIntensity = night * 0.7;
    this.stationMats.light.emissiveIntensity = 0.12 + night * 2.1;
    this.activity.setNight(night); this.streetTraffic?.setNight(night);
    this.sky.visible = day > 0.01;
    this.scene.background = this.nightBackground;
    if (this.renderer) this.renderer.toneMappingExposure = 0.75 + night * 0.08;
    const u = this.sky.material.uniforms; u.turbidity.value = 4 + 4 * (1 - dusk); u.rayleigh.value = 1.2 + 1.6 * (1 - dusk);
  }

  /** Visual service activity; call with simulation state after advancing the fixed-step game. */
  updateActivity(dt: number, state: WorldActivityState) {
    this.activity.update(Math.min(0.1, Math.max(0, dt)), state);
    this.streetTraffic?.update(Math.min(0.1, Math.max(0, dt)));
  }

  /** Three explicit render-cost presets; no simulation or service frequency changes. */
  setQuality(quality: 'high' | 'balanced' | 'low') {
    this.quality = quality;
    if (this.bloom) this.bloom.enabled = quality === 'high' && this.night > 0.1;
    if (this.smaa) this.smaa.enabled = quality !== 'low';
    const size = quality === 'high' ? 2048 : quality === 'balanced' ? 1024 : 512;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;
    }
    this.activity.setQuality(quality); this.streetTraffic?.setQuality(quality);
  }

  private applyEnvironment() {
    if (!this.renderer || !this.hdr || this.envTexture) return;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromEquirectangular(this.hdr).texture; pmrem.dispose(); this.hdr.dispose();
    this.scene.environment = this.envTexture;
  }

  /** Objects tagged with userData.lod (max view distance in m) are hidden beyond it in update(). */
  private collectLod() {
    this.lod = [];
    const box = new THREE.Box3();
    this.scene.traverse(o => {
      const d = o.userData.lod as number | undefined; if (!d) return;
      let center: THREE.Vector3;
      if (o.userData.center) center = (o.userData.center as THREE.Vector3).clone();
      else if ((o as THREE.InstancedMesh).isInstancedMesh) { const im = o as THREE.InstancedMesh; if (!im.boundingSphere) im.computeBoundingSphere(); center = im.boundingSphere!.center.clone(); }
      else if ((o as THREE.Mesh).geometry) { const g = (o as THREE.Mesh).geometry; if (!g.boundingSphere) g.computeBoundingSphere(); center = g.boundingSphere!.center.clone(); }
      else { box.setFromObject(o); center = box.getCenter(new THREE.Vector3()); }
      this.lod.push({ obj: o, center, dist2: d * d, horizontal: !!o.userData.lodHorizontal });
    });
  }
}
