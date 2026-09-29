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

export type { BuildingFootprint } from './world/buildings';
export type { CorridorData } from './world/corridor';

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
  private lod: { obj: THREE.Object3D; center: THREE.Vector3; dist2: number }[] = [];
  private lastRes = new THREE.Vector2();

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
    buildStations(outer, inner, this.pairOI, stationMaterials(this.tex), this.platformsGroup);
    this.facade = facadeMaterials(this.tex);
    this.collectLod();
    this.setTimeOfDay(10);
  }

  /** Extrude real building footprints ([lon, lat] rings with height) into textured blocks. Returns the count built. */
  addBuildings(list: BuildingFootprint[]): number {
    const n = buildBuildings(list, this.proj, this.ground, this.facade, this.buildingsGroup);
    this.collectLod(); return n;
  }

  /** Surrounding railways, roads, water and parks from public/data/corridor.json. */
  addCorridor(data: CorridorData) {
    buildCorridor(data, this.proj, this.ground, [this.outer, this.inner], this.tex, this.trackMats, this.corridorGroup);
    this.collectLod();
  }

  /** Wires renderer-dependent setup (shadow map type, HDRI environment). Called by createComposer; usable on its own. */
  attachRenderer(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.tex.maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.applyEnvironment();
  }

  /**
   * RenderPass -> OutputPass (tone mapping, sRGB) -> UnrealBloom (strength 0.25, threshold 0.9 on the tone-mapped image,
   * so only the sun, lamps and highlights glow) -> SMAA. Resizes itself with the window.
   */
  createComposer(renderer: THREE.WebGLRenderer, camera: THREE.Camera): EffectComposer {
    this.attachRenderer(renderer);
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(this.scene, camera));
    composer.addPass(new OutputPass());
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.25, 0.4, 0.9));
    composer.addPass(new SMAAPass());
    addEventListener('resize', () => composer.setSize(innerWidth, innerHeight));
    return composer;
  }

  /** Call once per frame: re-centres the shadow camera on the viewer and applies distance LOD to detail objects. */
  update(cameraPosition: THREE.Vector3) {
    this.sun.target.position.copy(cameraPosition);
    this.sun.position.copy(cameraPosition).addScaledVector(this.sunDir, 600);
    this.sun.target.updateMatrixWorld();
    for (const l of this.lod) l.obj.visible = l.center.distanceToSquared(cameraPosition) < l.dist2;
    if (this.lastRes.x !== innerWidth || this.lastRes.y !== innerHeight) { this.lastRes.set(innerWidth, innerHeight); this.wireMaterial.resolution.set(innerWidth, innerHeight); }
  }

  setTimeOfDay(hours: number) {
    // sun elevation/azimuth from clock (Tokyo late September; approximate)
    const t = (hours - 6) / 12; const elev = Math.sin(Math.PI * Math.min(Math.max(t, 0), 1)) * 55 + (t < 0 || t > 1 ? -10 : 2);
    const az = 90 + 180 * t;
    const phi = THREE.MathUtils.degToRad(90 - elev), theta = THREE.MathUtils.degToRad(az);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
    this.sky.material.uniforms.sunPosition.value.copy(this.sunDir);
    const day = Math.max(0, Math.min(1, (elev + 5) / 20)); const dusk = Math.max(0, Math.min(1, (elev - 2) / 12));
    this.sun.intensity = 0.15 + 2.3 * day;
    this.sun.color.setHSL(0.09, 0.6, 0.72 + 0.28 * dusk);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 600);
    this.hemi.intensity = 0.15 + 0.65 * day;
    this.hemi.color.setHSL(0.62, 0.5, 0.55 + 0.35 * day);
    (this.scene.fog as THREE.Fog).color.setHSL(0.6, 0.25 - 0.1 * (1 - day), 0.18 + 0.62 * day);
    this.scene.environmentIntensity = 0.1 + 0.5 * day;
    const night = 1 - Math.max(0, Math.min(1, (elev + 2) / 8));
    for (const m of this.facade.walls) m.emissiveIntensity = night * 1.1;
    const u = this.sky.material.uniforms; u.turbidity.value = 4 + 4 * (1 - dusk); u.rayleigh.value = 1.2 + 1.6 * (1 - dusk);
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
      this.lod.push({ obj: o, center, dist2: d * d });
    });
  }
}
