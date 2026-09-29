import type { Game } from '../core/game';
export type CamMode = 'cab' | 'chase' | 'trackside' | 'orbit' | 'map';
export type Quality = 'high' | 'balanced' | 'low';
export interface ViewActions {
  camera(mode: CamMode): void; observer(enabled: boolean): void; pause(): void; doors(): void;
  notch(delta: number): void; neutral(): void; emergency(): void; recover(): void; tasc(): void; time(): void;
  fov(value: number): void; quality(value: Quality): void; volume(value: number): void; diagnostics(enabled: boolean): void;
}
/** Pointer and touch input use the same dispatcher as keyboard controls. */
export class Shell {
  readonly diagnostics: HTMLElement;
  private root: HTMLElement;
  private cameraSelect: HTMLSelectElement; private modeSelect: HTMLSelectElement;
  private pauseButton: HTMLButtonElement; private recovery: HTMLButtonElement;
  private assist: HTMLInputElement; private pace: HTMLButtonElement; private restore: HTMLButtonElement;
  hidden = false;
  constructor(private game: Game, actions: ViewActions, quality: Quality, observer: boolean) {
    this.root = document.createElement('nav'); this.root.id = 'toolbar'; this.root.setAttribute('aria-label', 'View and simulation controls');
    this.root.innerHTML = `<div class="view-controls">
      <label class="sr-only" for="play-mode">Simulation mode</label><select id="play-mode"><option value="driver">Drive</option><option value="observer">Watch trains</option></select>
      <label class="sr-only" for="camera-select">Camera</label><select id="camera-select"><option value="cab">1 · Cab</option><option value="chase">2 · Follow</option><option value="trackside">3 · Trackside</option><option value="orbit">4 · Orbit</option><option value="map">5 · Route map</option></select>
      <button type="button" id="pause-button" title="Pause / resume (P)">Pause</button><button type="button" id="hide-ui" title="Hide interface (U)">Hide UI</button>
      <details id="settings"><summary aria-label="Open settings">Settings</summary><div class="settings-panel">
        <label>Lens / field of view <input id="lens" type="range" min="30" max="80" step="1" value="55"><output id="lens-value">55°</output></label>
        <label>Rendering quality <select id="render-quality"><option value="high">High</option><option value="balanced">Balanced</option><option value="low">Performance</option></select></label>
        <label>Sound <input id="sound-level" type="range" min="0" max="100" step="5" value="60"></label>
        <label class="check-row"><input type="checkbox" id="tasc-assist"> TASC station stop assist</label>
        <label class="check-row"><input type="checkbox" id="performance-stats"> Show performance</label>
        <button type="button" id="time-scale">Time ×1</button><button type="button" id="recover-stop" hidden>Recover missed stop</button><button type="button" id="help-toggle">Keyboard controls</button>
        <p>Watch trains drives automatically. Traffic and timetables are simulated.</p>
      </div></details></div>`;
    document.body.append(this.root);
    this.restore = document.createElement('button'); this.restore.id = 'restore-ui'; this.restore.textContent = 'Show controls · U'; this.restore.hidden = true; this.restore.onclick = () => this.toggleHidden(); document.body.append(this.restore);
    this.diagnostics = document.createElement('pre'); this.diagnostics.id = 'performance'; this.diagnostics.hidden = true; this.diagnostics.setAttribute('aria-label', 'Renderer performance'); document.body.append(this.diagnostics);
    const el = <T extends HTMLElement>(id: string) => this.root.querySelector<T>('#' + id)!;
    this.cameraSelect = el('camera-select'); this.modeSelect = el('play-mode'); this.pauseButton = el('pause-button'); this.recovery = el('recover-stop'); this.assist = el('tasc-assist'); this.pace = el('time-scale');
    this.modeSelect.value = observer ? 'observer' : 'driver';
    this.cameraSelect.onchange = () => { actions.camera(this.cameraSelect.value as CamMode); this.cameraSelect.blur(); };
    this.modeSelect.onchange = () => { actions.observer(this.modeSelect.value === 'observer'); this.modeSelect.blur(); };
    this.pauseButton.onclick = actions.pause; this.recovery.onclick = actions.recover; this.assist.onchange = actions.tasc; this.pace.onclick = actions.time;
    el('hide-ui').onclick = () => this.toggleHidden(); el('help-toggle').onclick = () => document.getElementById('help')!.classList.toggle('hidden');
    const lens = el<HTMLInputElement>('lens'); lens.oninput = () => { actions.fov(Number(lens.value)); el('lens-value').textContent = lens.value + '°'; };
    const preset = el<HTMLSelectElement>('render-quality'); preset.value = quality; preset.onchange = () => actions.quality(preset.value as Quality);
    const volume = el<HTMLInputElement>('sound-level'); volume.oninput = () => actions.volume(Number(volume.value) / 100);
    const stats = el<HTMLInputElement>('performance-stats'); stats.onchange = () => { this.diagnostics.hidden = !stats.checked; actions.diagnostics(stats.checked); };
    const touch = document.createElement('div'); touch.id = 'drive-controls'; touch.setAttribute('aria-label', 'Train controls');
    touch.innerHTML = '<button type="button" data-drive="down" aria-label="Increase brake or reduce power">− Brake</button><button type="button" data-drive="neutral">Neutral</button><button type="button" data-drive="up" aria-label="Release brake or increase power">Power +</button><button type="button" data-drive="doors">Doors</button><button type="button" data-drive="emergency" class="emergency">EB</button>';
    const handlers: Record<string, () => void> = { down: () => actions.notch(-1), up: () => actions.notch(1), neutral: actions.neutral, doors: actions.doors, emergency: actions.emergency };
    touch.querySelectorAll<HTMLButtonElement>('button').forEach(button => { button.onclick = () => handlers[button.dataset.drive!](); }); document.body.append(touch);
    document.getElementById('notch')!.addEventListener('wheel', e => { if (this.hidden || game.autoDrive) return; e.preventDefault(); actions.notch(e.deltaY < 0 ? 1 : -1); }, { passive: false });
  }
  get menuOpen() { return (this.root.querySelector('#settings') as HTMLDetailsElement).open; }
  setCamera(mode: CamMode) { this.cameraSelect.value = mode; }
  setObserver(enabled: boolean) { this.modeSelect.value = enabled ? 'observer' : 'driver'; document.body.classList.toggle('observer', enabled); }
  toggleHidden() { this.hidden = !this.hidden; document.body.classList.toggle('cinematic', this.hidden); this.restore.hidden = !this.hidden; (this.root.querySelector('#settings') as HTMLDetailsElement).open = false; }
  update() {
    this.pauseButton.textContent = this.game.paused ? 'Resume' : 'Pause'; this.pauseButton.setAttribute('aria-pressed', String(this.game.paused));
    this.assist.checked = this.game.atc.tascEnabled; this.assist.disabled = this.game.autoDrive; this.pace.textContent = `Time ×${this.game.timeScale}`;
    this.recovery.hidden = !this.game.missedStop; this.recovery.disabled = Math.abs(this.game.train.v) >= .01;
    const inline = document.querySelector<HTMLButtonElement>('#inline-recover'); if (inline) { inline.hidden = !this.game.missedStop; inline.disabled = Math.abs(this.game.train.v) >= .01; }
  }
}
