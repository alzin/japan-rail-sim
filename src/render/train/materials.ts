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
}

const cache = new Map<string, TrainMaterials>();

/** Brushed steel variation: deterministic grain and a gently weathered lower sill. */
function steelRoughness(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d')!;
  const image = g.createImageData(c.width, c.height);
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const grain = Math.sin(y * 92.71 + x * 0.02) * 9 + Math.sin(x * 0.61) * 3;
    const sill = Math.max(0, 1 - Math.abs(x / 64 - 1.0) / 0.32) * 32;
    const value = 190 + grain + sill, i = (y * c.width + x) * 4;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = value; image.data[i + 3] = 255;
  }
  g.putImageData(image, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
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
  // No private envMap: steel, paint and glass all reflect the world's current environment.
  const stainless = new THREE.MeshPhysicalMaterial({ color: 0xc3c7cb, metalness: 0.86, roughness: 0.48, roughnessMap: steelRoughness(), envMapIntensity: 1.05, normalMap: corrugationNormalMap(), normalScale: new THREE.Vector2(0.17, 0.17) });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2b2e31, roughness: 0.8, metalness: 0.3 });
  const green = new THREE.MeshPhysicalMaterial({ color: stock.livery.stripe, roughness: 0.32, metalness: 0.08, clearcoat: 0.65, clearcoatRoughness: 0.22, envMapIntensity: 0.75 });
  const roofGrey = new THREE.MeshStandardMaterial({ color: 0x9fa4a8, roughness: 0.6, metalness: 0.4 });
  const interior = new THREE.MeshStandardMaterial({ color: 0x929995, roughness: 0.85, metalness: 0.0, emissive: 0x75847e, emissiveIntensity: 0.24, side: THREE.DoubleSide });
  const gloss = new THREE.MeshPhysicalMaterial({ color: 0x101518, roughness: 0.2, metalness: 0.16, clearcoat: 0.8, envMapIntensity: 0.85 });
  const ledMap = ledTexture();
  const led = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: ledMap, emissiveIntensity: 1.6, roughness: 0.4 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0f1113, roughness: 0.9, metalness: 0.0 });
  const screen = new THREE.MeshStandardMaterial({ color: 0x06090c, emissive: 0x123a4a, emissiveIntensity: 0.9, roughness: 0.25 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x4a4d50, metalness: 0.7, roughness: 0.45 });
  const seat = new THREE.MeshStandardMaterial({ color: 0x3d6b57, roughness: 0.95 });
  const lensOff = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.2, metalness: 0.4 });
  const tintedGlass = new THREE.MeshPhysicalMaterial({ color: 0x50625f, roughness: 0.09, metalness: 0.0, clearcoat: 1, envMapIntensity: 0.8, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false });
  const clearGlass = new THREE.MeshPhysicalMaterial({ color: 0xdde6ee, roughness: 0.07, metalness: 0.0, envMapIntensity: 0.3, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false });
  const slots: THREE.Material[] = [];
  slots[SLOT.stainless] = stainless; slots[SLOT.dark] = dark; slots[SLOT.green] = green; slots[SLOT.roofGrey] = roofGrey; slots[SLOT.interior] = interior;
  slots[SLOT.gloss] = gloss; slots[SLOT.led] = led; slots[SLOT.rubber] = rubber; slots[SLOT.screen] = screen; slots[SLOT.darkMetal] = darkMetal; slots[SLOT.seat] = seat; slots[SLOT.lensOff] = lensOff;
  const m: TrainMaterials = { slots, stainless, dark, green, darkMetal, rubber, lensOff, tintedGlass, clearGlass };
  cache.set(stock.id, m);
  return m;
}
