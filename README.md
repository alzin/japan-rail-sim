# Japan Rail Sim — 山手線 E235 運転シミュレータ

[![Deploy](https://github.com/alzin/japan-rail-sim/actions/workflows/deploy.yml/badge.svg)](https://github.com/alzin/japan-rail-sim/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**▶ Published version: <https://alzin.github.io/japan-rail-sim/>** (WebGL2 browser)

A browser-based Japanese railway **driving** simulator built from **real data**: the JR East Yamanote Line
(outer loop, 外回り) with an E235-0 series 11-car train. Runs in any WebGL2 browser, no install.

Choose **Drive** for manual operation or **Watch trains** for automatic departures, station stops and dwell cycles. Camera controls, a clean interface toggle, an operational route map, touch controls and quality settings are available during a journey. The train has working cab displays, articulated bogies, scene-based reflections and shadows; stations have synchronized platform doors and animated passenger activity. The Shinagawa–Osaki corridor includes additional facade and trackside detail. [World sources and fidelity notes](docs/world-realism.md) distinguish mapped geography from procedural architectural detail.

The [implementation and browser validation report](docs/implementation-2026-09-29/README.md) covers the local realism update and its remaining limits. Local changes appear on the published site only after deployment.

Existing products either visualise (Mini Tokyo 3D) or simulate on hand-built routes for Windows only
(BVE Trainsim / openBVE). This project drives on the real map, on real terrain, between real buildings.

![cab](docs/cab-view.jpg)
![chase](docs/chase-view.jpg)

## What is real

| Item | Source |
|---|---|
| Track centreline (877 points, 34.54 km closed loop), both loops | OpenStreetMap route relations 1972920 / 1972960, ODbL |
| All 30 stations (JP / EN / kana names, JY codes, positions) | OpenStreetMap |
| Line speed 90 km/h, D-ATC, 1067 mm gauge, 1500 V DC, viaduct / embankment / tunnel sections | OpenStreetMap way tags |
| **Ground elevation** at every track point (0.8 m – 41.5 m) | 国土地理院 GSI 5 m DEM tiles (`dem5a`, fallback `dem10b`) |
| Buildings ±150 m with heights (`height` / `building:levels`), facades procedural | OpenStreetMap |
| Other railways (Keihin-Tohoku, Saikyo, Tokaido, Shinkansen, subways…), roads with widths, bridges, rivers, parks | OpenStreetMap (`corridor.json`) |
| PBR surface textures (ballast, concrete, asphalt, paving, steel, brick) + HDRI sky | Poly Haven, CC0 (`public/textures/CREDITS.md`) |
| E235-0: 11 cars 6M5T, 20 m × 2.95 m × 3.62 m, 302.6 t tare, 3360 kW (24 × MT79 140 kW), 3.0 km/h/s start, 4.2 / 4.5 km/h/s service / emergency, one-handle P1–P5 / B1–B8 / EB, DT80 bogies 13.8 m centres, 4 doors per side at 4.82 m pitch | JR East / J-TREC published specifications |
| Running resistance | JR EMU formula (1.65+0.0247V)Wm + (0.78+0.0028V)Wt + (0.028+0.0078(n−1))V² [kgf] |
| Curve resistance 800/R; curve speed from 105 mm cant + 60 mm deficiency; jerk limit 0.8 m/s³; regen fade-out below 7 km/h with air blending | JIS / JR practice |
| D-ATC one-step brake pattern incl. train-ahead spacing, TASC platform stop, ±35 cm platform-door tolerance, doors interlock, passenger load by time of day (160 % peak) | JR East Yamanote operating practice |
| Timetable | Generated kinematically per segment with JR-style 5 s rounding; Shinagawa→Yoyogi 17 min like the real service |

Still approximated (marked in code): platform side defaults to "island between the loops" (right in each train's
direction of travel; per-station `doorSide` override available); AI trains begin at even spacing with nominal 4 min service density rather than the published
timetable; the E235 and station furniture are procedural geometry, not licensed CAD; audio is synthesised.

## Run

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # production build in dist/
npm test             # simulation, station activity and train geometry regressions (Node 24)
```

Deployment: every push to `master` builds and publishes to GitHub Pages via
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml). The workflow sets `BASE_PATH=/<repo>/`
so assets resolve under the project subpath; locally the base is `/`.

Data pipeline (all from public sources, resumable, no npm dependencies):

```bash
npm run data:fetch                      # Overpass: track relations + stations -> route files
npm run data:elevation                  # GSI DEM elevation onto every track point
npm run data:buildings && node scripts/filter-buildings.mjs   # building footprints ±150 m
npm run data:corridor                   # other railways, roads, water, parks
node scripts/fetch-textures.mjs         # Poly Haven CC0 textures + HDRI
```

Overpass note: the main server is often overloaded; the scripts rotate mirrors and resume from progress files.
`overpass.osm.ch` has no Japan data. `maps.mail.ru` is the most reliable fallback.

## Controls (ワンハンドルマスコン)

| Key | Action |
|---|---|
| ↑ / W | notch up toward P5 |
| ↓ / S | notch down toward B8, then EB |
| Space | Emergency brake (latched until stopped) |
| N | Neutral |
| Enter | Open / close doors (traction is inhibited until doors are closed) |
| T | TASC auto-stop on/off |
| H | Horn |
| 1–5 | Cab / follow / trackside / orbit / labeled route map |
| O | Switch between manual driving and automatic observer service |
| U | Hide / restore the entire interface |
| P | Pause, F ×4 time, ? show/hide help |

Orbit supports drag and wheel zoom; scrolling changes the controller only over the **HANDLE** display. On touch screens use the Brake, Neutral, Power, Doors and EB buttons. Settings includes field of view, sound level, rendering quality, TASC, and measured frame/renderer statistics. A hidden tab pauses the service. Emergency braking must be acknowledged with **N** after stopping; after a manual power-on TASC arrival, return the handle to **N** before applying power again. A missed or misaligned stop offers **Recover missed stop** once stationary and the platform is clear (−25 points).

The automatic service uses the same 240 Hz simulation, traffic occupancy and braking authority as manual operation. To run the extended full-circuit regression in PowerShell:

```powershell
$env:SIM_FULL_LOOP = '1'
npm test
Remove-Item Env:\SIM_FULL_LOOP
```

The default test run covers all station starts, occupied track lengths and loop wrapping, TASC/manual brake arbitration, overruns and recovery, three automatic stops, platform activity, wheel contact and shared rendering-resource disposal. Diagnostics are opt-in under Settings; GPU timing is shown only when supported by the browser.

Scoring per station: S (±35 cm) 100 · A (≤1 m) 80 · B (≤3 m) 50 · C (≤10 m) 20 · D 0, minus 1 point per 10 s late.
Moving with doors open triggers EB and −50.

## Architecture

```
scripts/                   data pipeline (Node): Overpass, GSI DEM decoder, Poly Haven, filters
public/data/               yamanote_outer.json / yamanote_inner.json (with elevation), buildings.json, corridor.json
src/core/geo.ts            WGS84 -> local ENU metres
src/core/track.ts          arc-length track (2 m samples), DEM elevation, curvature, grade, speed limits, stations
src/core/rollingStock.ts   vehicle spec sheet (E235-0)
src/core/physics.ts        traction curve, regen+air blended brake, jerk limit, resistances, adhesion, load
src/core/atc.ts            D-ATC pattern + TASC controller
src/core/schedule.ts       timetable generator
src/core/game.ts           session: doors, arrivals, scoring, AI traffic, train-ahead spacing
src/render/world.ts        orchestrator: lighting, HDRI, shadows, composer, LOD
src/render/world/*.ts      trackwork, terrain, catenary, stations, buildings, corridor, textures
src/render/trainMesh.ts    articulated E235 (src/render/train/*: body profile, doors, bogies, cab interior)
src/render/train/instruments.ts live in-cab speed, braking and next-stop screens
src/ui/hud.ts              compact driving status and service guidance
src/ui/shell.ts            shared pointer/touch controls, camera and quality settings
src/ui/routeMap.ts         labeled geographic operating map and simulated train positions
src/ui/performance.ts      frame percentiles, draw counts and optional GPU timer queries
src/ui/audio.ts            procedural VVVF / rolling / joints / brake / chime audio
src/main.ts                loop (240 Hz physics), cameras, input, snapshot hook
```

Dev verification: with the dev server running, `window.__sim.snapshot('cab'|'chase'|'trackside'|'orbit'|'map')`
renders one frame and returns a JPEG data URL; POST it to `/__snap?name=x` to save `docs/shots/x.jpg`.

## Roadmap to a sellable product

1. Every JR East Tokyo line and the private railways through the same pipeline (it is line-agnostic).
2. Real timetables and live delays from the Public Transportation Open Data Center (ODPT) API.
3. Licensed rolling-stock CAD, station interiors, photogrammetry facades; recorded E235 audio.
4. Weather, night operation with real signal/lighting inventories, rain adhesion.
5. Multiplayer dispatch (Cloudflare Durable Objects), scenario editor, driver-training scoring reports.

## Contributing

Issues and pull requests are welcome. Run `npm run build` (type-check + bundle) before opening a PR.

## Support the project

If you enjoy driving the Yamanote Line, you can support development on
[Ko-fi](https://ko-fi.com/alzin),
[PayPal](https://paypal.me/ghaithalzin) or [card via Stripe](https://buy.stripe.com/9B6bJ2e9Deue0PT7nN7N600). Support is optional and buys no priority on
issues or pull requests.

## License

The source code is released under the [MIT License](LICENSE).

Bundled data keeps its own licence: map data © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/);
elevation © 国土地理院 (GSI Japan); textures and HDRI CC0 from Poly Haven ([credits](public/textures/CREDITS.md)).
Not affiliated with or endorsed by JR East.
