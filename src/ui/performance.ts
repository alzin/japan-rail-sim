import type * as THREE from 'three';

/** Non-blocking, opt-in frame diagnostics; GPU time is reported only when supported. */
export class PerformanceMonitor {
  private samples: number[] = [];
  private lastReport = 0;
  private gpuMs: number | null = null;
  private pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  private gl: WebGL2RenderingContext;
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  enabled = false;
  constructor(private renderer: THREE.WebGLRenderer, private output: HTMLElement) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.ext = this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }
  begin() {
    if (!this.enabled || !this.ext) return;
    const gl = this.gl;
    if (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = this.pending.shift()!;
      if (!gl.getParameter(this.ext.GPU_DISJOINT_EXT)) this.gpuMs = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(query);
    }
    if (this.pending.length >= 4) return;
    this.active = gl.createQuery();
    if (this.active) gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.active);
  }
  end(frameMs: number, cpuMs: number, now: number) {
    if (this.active && this.ext) {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.pending.push(this.active); this.active = null;
    }
    if (!this.enabled) { this.samples.length = 0; return; }
    this.samples.push(frameMs); if (this.samples.length > 180) this.samples.shift();
    if (now - this.lastReport < 500) return;
    this.lastReport = now;
    const sorted = [...this.samples].sort((a, b) => a - b);
    const avg = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    const { calls, triangles } = this.renderer.info.render;
    this.output.textContent = `${Math.round(1000 / Math.max(avg, 1))} FPS · p95 ${sorted[Math.floor((sorted.length - 1) * .95)].toFixed(1)} ms\nCPU ${cpuMs.toFixed(1)} ms · GPU ${this.gpuMs === null ? 'unavailable' : this.gpuMs.toFixed(1) + ' ms'}\n${calls.toLocaleString()} draws · ${(triangles / 1000000).toFixed(2)} M triangles\n${this.renderer.info.memory.geometries} geometries · ${this.renderer.info.memory.textures} textures`;
  }
  reset() { this.samples.length = 0; this.lastReport = 0; this.gpuMs = null; this.pending.length = 0; this.active = null; }
}
