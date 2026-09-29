import * as THREE from 'three';

/** Poly Haven PBR sets downloaded by scripts/fetch-textures.mjs into public/textures/. */
export type TexSlot = 'ballast' | 'concrete' | 'asphalt' | 'paving' | 'metal' | 'facade';

interface PbrSet { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }

/** Mean linear albedo of each diffuse map (measured), so a material's `color` can be treated as the desired mean albedo. */
const MEAN_ALBEDO: Record<TexSlot, number> = { ballast: 0.40, concrete: 0.20, asphalt: 0.13, paving: 0.19, metal: 0.30, facade: 0.30 };

/**
 * Lazily loads the PBR sets and assigns them to materials once the images arrive, so the world can be built
 * synchronously with flat colours and gain detail a moment later. Missing files simply leave the flat colour.
 */
export class TextureLibrary {
  private loader = new THREE.TextureLoader();
  private sets = new Map<TexSlot, PbrSet>();
  maxAnisotropy = 8;

  private get(slot: TexSlot): PbrSet {
    let s = this.sets.get(slot);
    if (!s) {
      const mk = (suffix: string, srgb: boolean) => {
        const t = this.loader.load(`${import.meta.env.BASE_URL}textures/${slot}_${suffix}.jpg`, undefined, undefined, () => { /* keep flat colour */ });
        t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = this.maxAnisotropy;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        return t;
      };
      s = { map: mk('diff', true), normalMap: mk('nor', false), roughnessMap: mk('rough', false) };
      this.sets.set(slot, s);
    }
    return s;
  }

  /**
   * Standard material with the slot's PBR maps. UVs are expected in "tile" units (1 = one texture repeat), so the
   * caller chooses the world size of a tile when generating UVs.
   */
  standard(slot: TexSlot, opts: Omit<THREE.MeshStandardMaterialParameters, 'normalScale'> & { normalScale?: number } = {}): THREE.MeshStandardMaterial {
    const s = this.get(slot);
    const { normalScale = 0.8, color = 0xffffff, ...rest } = opts;
    const mat = new THREE.MeshStandardMaterial({
      map: s.map, normalMap: s.normalMap, roughnessMap: s.roughnessMap,
      normalScale: new THREE.Vector2(normalScale, normalScale), roughness: 1, metalness: 0, ...rest,
    });
    // `color` is the intended mean albedo: divide by the map's mean so the texture only modulates around it
    mat.color.set(color as THREE.ColorRepresentation).multiplyScalar(1 / MEAN_ALBEDO[slot]);
    return mat;
  }
}
