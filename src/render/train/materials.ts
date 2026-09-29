import * as THREE from 'three';
import type { RollingStock } from '../../core/rollingStock';

/**
 * Shared materials for the E235 model. One set per rolling-stock id so all 11 cars (and AI trains)
 * share shader programs. Static car parts are merged into a single mesh whose material array is
 * indexed by SLOT; movable parts (doors, wheels, pantograph, lever) use the named materials.
 */
export const SLOT = {
  stainless: 0,  // brushed stainless body (MeshPhysical, corrugation normal map)
  dark: 1,       // underframe, bogie frames, cab desk, rubber-ish dark grey
  green: 2,      // Yamanote green (#B1CB39): doors, roof-edge band, cab face band
  roofGrey: 3,   // roof equipment (air-conditioner, ventilators)
  interior: 4,   // interior lining (double sided so it reads from inside the hollow body)
  gloss: 5,      // glossy black cab face panel
  led: 6,        // amber LED destination display (emissive canvas)
  rubber: 7,     // black window rubber / door edge seals
  screen: 8,     // TIMS monitor glass (plain dark emissive panel)
  darkMetal: 9,  // wheels, axles, springs, air tanks
  seat: 10,      // saloon seat moquette
  lensOff: 11,   // unlit lamp lens
} as const;
export const SLOT_COUNT = 12;

export interface TrainMaterials {
  slots: THREE.Material[];
  stainless: THREE.MeshPhysicalMaterial;
  dark: THREE.MeshStandardMaterial;
  green: THREE.MeshPhysicalMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  lensOff: THREE.MeshStandardMaterial;
  tintedGlass: THREE.MeshPhysicalMaterial;
  clearGlass: THREE.MeshPhysicalMaterial;
  envMap: THREE.Texture;
}

const cache = new Map<string, TrainMaterials>();

/** Small procedural sky/ground equirect used as reflection source (the world has no environment map). */
function makeEnvMap(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#6d8dbd'); grad.addColorStop(0.42, '#c9d8e8'); grad.addColorStop(0.5, '#eef2f6');
  grad.addColorStop(0.55, '#8d8b82'); grad.addColorStop(1, '#3a3a36');
  g.fillStyle = grad; g.fillRect(0, 0, 256, 128);
  const t = new THREE.CanvasTexture(c); t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Procedural normal map: horizontal beads (55 mm pitch) on the sill panel between 1.20 m and 1.92 m above rail,
 * i.e. below the window sill (1.97 m). The body UVs are u = height / 4 m, v = length / 10 m, so canvas x is height.
 */
function corrugationNormalMap(): THREE.CanvasTexture {
  const w = 1024, h = 4, pxPerM = w / 4;
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!;
  const img = g.createImageData(w, h);
  for (let x = 0; x < w; x++) {
    const y = x / pxPerM; // metres above rail
    let nu = 0;
    if (y > 1.20 && y < 1.92) nu = 0.55 * Math.sin(2 * Math.PI * y / 0.055);
    for (let r = 0; r < h; r++) { const i = (r * w + x) * 4; img.data[i] = 128 + nu * 127; img.data[i + 1] = 128; img.data[i + 2] = 255; img.data[i + 3] = 255; }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}

/** Amber LED destination display texture (山手線). */
function ledTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 64; const g = c.getContext('2d')!;
  g.fillStyle = '#050505'; g.fillRect(0, 0, 512, 64);
  g.fillStyle = '#ff8a00'; g.font = 'bold 44px "Noto Sans JP", "Yu Gothic", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('山手線', 256, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function getTrainMaterials(stock: RollingStock): TrainMaterials {
  const hit = cache.get(stock.id); if (hit) return hit;
  const envMap = makeEnvMap();
  const stainless = new THREE.MeshPhysicalMaterial({ color: 0xcfd3d6, metalness: 0.9, roughness: 0.35, envMap, envMapIntensity: 0.9, normalMap: corrugationNormalMap(), normalScale: new THREE.Vector2(0.22, 0.22) });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2b2e31, roughness: 0.8, metalness: 0.3 });
  const green = new THREE.MeshPhysicalMaterial({ color: stock.livery.stripe, roughness: 0.4, metalness: 0.1, clearcoat: 0.5, clearcoatRoughness: 0.2, envMap, envMapIntensity: 0.6 });
  const roofGrey = new THREE.MeshStandardMaterial({ color: 0x9fa4a8, roughness: 0.6, metalness: 0.4 });
  const interior = new THREE.MeshStandardMaterial({ color: 0x5a5f66, roughness: 0.9, metalness: 0.0, emissive: 0x2c2f35, emissiveIntensity: 0.6, side: THREE.DoubleSide });
  const gloss = new THREE.MeshPhysicalMaterial({ color: 0x0b0e12, roughness: 0.15, metalness: 0.3, envMap, envMapIntensity: 1.0 });
  const ledMap = ledTexture();
  const led = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: ledMap, emissiveIntensity: 1.6, roughness: 0.4 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0f1113, roughness: 0.9, metalness: 0.0 });
  const screen = new THREE.MeshStandardMaterial({ color: 0x06090c, emissive: 0x123a4a, emissiveIntensity: 0.9, roughness: 0.25 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x4a4d50, metalness: 0.7, roughness: 0.45 });
  const seat = new THREE.MeshStandardMaterial({ color: 0x3d6b57, roughness: 0.95 });
  const lensOff = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.2, metalness: 0.4 });
  const tintedGlass = new THREE.MeshPhysicalMaterial({ color: 0x1a2229, roughness: 0.05, metalness: 0.0, envMap, envMapIntensity: 1, transparent: true, opacity: 0.9 });
  const clearGlass = new THREE.MeshPhysicalMaterial({ color: 0xdde6ee, roughness: 0.05, metalness: 0.0, envMap, envMapIntensity: 0.4, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false });
  const slots: THREE.Material[] = [];
  slots[SLOT.stainless] = stainless; slots[SLOT.dark] = dark; slots[SLOT.green] = green; slots[SLOT.roofGrey] = roofGrey; slots[SLOT.interior] = interior;
  slots[SLOT.gloss] = gloss; slots[SLOT.led] = led; slots[SLOT.rubber] = rubber; slots[SLOT.screen] = screen; slots[SLOT.darkMetal] = darkMetal; slots[SLOT.seat] = seat; slots[SLOT.lensOff] = lensOff;
  const m: TrainMaterials = { slots, stainless, dark, green, darkMetal, rubber, lensOff, tintedGlass, clearGlass, envMap };
  cache.set(stock.id, m);
  return m;
}
