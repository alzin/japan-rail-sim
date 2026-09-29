/** WGS84 lon/lat -> local East-North metres (equirectangular; error < 0.1% within the 15 km Yamanote area). */
export interface LonLat { lon: number; lat: number }
const R = 6378137;
export class LocalProjection {
  private cosLat0: number;
  constructor(public origin: LonLat) { this.cosLat0 = Math.cos(origin.lat * Math.PI / 180); }
  /** returns [east, north] metres */
  toLocal(lon: number, lat: number): [number, number] {
    const dLon = (lon - this.origin.lon) * Math.PI / 180;
    const dLat = (lat - this.origin.lat) * Math.PI / 180;
    return [R * dLon * this.cosLat0, R * dLat];
  }
}
