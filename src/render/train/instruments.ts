import * as THREE from 'three';

export interface CabInstrumentState {
  speedKmh: number; limitKmh: number; notch: number;
  nextStation: string; distanceM: number; clock: string;
}

/** Three small, per-driver canvas displays. Shared car templates never own these textures. */
export class CabInstruments {
  private canvases: HTMLCanvasElement[] = [];
  private textures: THREE.CanvasTexture[] = [];
  private materials: THREE.MeshBasicMaterial[] = [];
  private lastKey = '';

  constructor(meshes: THREE.Mesh[]) {
    for (let i = 0; i < meshes.length; i++) {
      const c = document.createElement('canvas'); c.width = i === 2 ? 256 : 512; c.height = i === 2 ? 256 : 320;
      const texture = new THREE.CanvasTexture(c); texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = false; texture.minFilter = THREE.LinearFilter;
      const material = new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
      meshes[i].material = material; this.canvases.push(c); this.textures.push(texture); this.materials.push(material);
    }
    this.update({ speedKmh: 0, limitKmh: 0, notch: 0, nextStation: '山手線', distanceM: 0, clock: '--:--:--' });
  }

  update(s: CabInstrumentState) {
    const speed = Math.max(0, Math.round(s.speedKmh)), limit = Math.max(0, Math.round(s.limitKmh));
    const distance = Math.round(s.distanceM);
    // Automatic control uses continuous force demand; the physical cab display uses
    // discrete notch labels, while EB remains reserved for an actual emergency command.
    const notchLevel = s.notch <= -9 ? -9 : Math.max(-8, Math.min(5, Math.round(s.notch)));
    const key = [speed, limit, notchLevel, s.nextStation, distance, s.clock].join('|');
    if (key === this.lastKey) return; this.lastKey = key;
    this.canvases.forEach((c, i) => {
      const g = c.getContext('2d')!; g.fillStyle = '#08151b'; g.fillRect(0, 0, c.width, c.height);
      g.textAlign = 'left'; g.textBaseline = 'middle';
      if (i === 0) {
        g.fillStyle = '#19333c'; g.fillRect(0, 0, 512, 45);
        g.fillStyle = '#d5e7e7'; g.font = 'bold 25px sans-serif'; g.fillText('E235   運転情報', 18, 23);
        g.fillStyle = speed > limit ? '#ff836b' : '#ecf8f6'; g.font = 'bold 132px monospace'; g.fillText(String(speed).padStart(2, '0'), 30, 149);
        g.font = '25px sans-serif'; g.fillText('km/h', 292, 187);
        g.fillStyle = '#95ca6e'; g.font = 'bold 34px sans-serif'; g.fillText(`ATC  ${limit}`, 22, 256);
        const notch = notchLevel > 0 ? `P${notchLevel}` : notchLevel === -9 ? 'EB' : notchLevel < 0 ? `B${-notchLevel}` : 'N';
        g.fillStyle = '#132a32'; g.fillRect(363, 228, 125, 63);
        g.fillStyle = notchLevel === -9 ? '#ff836b' : '#a8ddd8'; g.font = 'bold 39px monospace'; g.fillText(notch, 383, 261);
      } else if (i === 1) {
        g.fillStyle = '#19333c'; g.fillRect(0, 0, 512, 45);
        g.fillStyle = '#d5e7e7'; g.font = 'bold 25px sans-serif'; g.fillText('次駅  NEXT STOP', 18, 23);
        g.font = 'bold 43px "Yu Gothic", sans-serif'; g.fillStyle = '#eff4f2'; g.fillText(s.nextStation, 20, 110, 472);
        g.font = distance < 0 ? 'bold 52px monospace' : 'bold 66px monospace'; g.fillStyle = distance < 0 ? '#ffb17c' : '#95ca6e';
        const distanceText = distance < 0 ? `OVER ${Math.abs(distance)} m` : distance > 999 ? `${(distance / 1000).toFixed(2)} km` : `${distance} m`;
        g.fillText(distanceText, 20, 197, 472);
        g.fillStyle = '#a9c2c6'; g.font = '32px monospace'; g.fillText(s.clock, 20, 275);
      } else {
        g.fillStyle = '#05090b'; g.beginPath(); g.arc(128, 128, 127, 0, Math.PI * 2); g.fill();
        const angle = (v: number) => (0.75 + Math.min(120, v) / 120 * 1.5) * Math.PI;
        g.textAlign = 'center'; g.font = '18px monospace';
        for (let v = 0; v <= 120; v += 10) {
          const a = angle(v), cA = Math.cos(a), sA = Math.sin(a);
          g.strokeStyle = '#b9c9cb'; g.lineWidth = v % 20 ? 2 : 4; g.beginPath(); g.moveTo(105 * cA + 128, 105 * sA + 128); g.lineTo(94 * cA + 128, 94 * sA + 128); g.stroke();
          if (v % 20 === 0) { g.fillStyle = '#b9c9cb'; g.fillText(String(v), 79 * cA + 128, 79 * sA + 128); }
        }
        const a = angle(speed); g.strokeStyle = '#f5f0d4'; g.lineWidth = 4; g.beginPath(); g.moveTo(128, 128); g.lineTo(86 * Math.cos(a) + 128, 86 * Math.sin(a) + 128); g.stroke();
        g.strokeStyle = '#90d561'; g.lineWidth = 7; g.beginPath(); g.arc(128, 128, 114, angle(Math.max(0, limit - 2)), angle(limit + 2)); g.stroke();
        g.fillStyle = '#eff4f2'; g.font = 'bold 29px monospace'; g.fillText(String(speed), 128, 185);
      }
      this.textures[i].needsUpdate = true;
    });
  }

  dispose() { this.textures.forEach(t => t.dispose()); this.materials.forEach(m => m.dispose()); }
}
