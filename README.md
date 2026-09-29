# Japan Rail Sim — 山手線 E235 運転シミュレータ

A browser-based Japanese railway **driving** simulator built from **real data**: the JR East Yamanote Line
(outer loop, 外回り) with an E235-0 series 11-car train. Runs in any WebGL2 browser, no install.

Existing products either visualise (Mini Tokyo 3D) or simulate on hand-built routes for Windows only
(BVE Trainsim / openBVE). This project drives on the real map.

## What is real

| Item | Source |
|---|---|
| Track centreline (877 points, 34.54 km, closed loop) | OpenStreetMap route relation 1972920 (outer) / 1972960 (inner), ODbL |
| All 30 station positions and names (JP / EN / kana) and JY codes | OpenStreetMap |
| Line speed 90 km/h, D-ATC, 1067 mm gauge, 1500 V DC, viaduct/embankment/tunnel tags | OpenStreetMap way tags |
| Building footprints ±150 m along the line, heights from `height` / `building:levels` | OpenStreetMap (`npm run data:buildings`) |
| E235-0: 11 cars (6M5T), 20 m cars, 302.6 t tare, 3360 kW (24 × MT79 140 kW), 3.0 km/h/s start, 4.2 / 4.5 km/h/s service / emergency brake, P1–P5 / B1–B8 / EB one-handle controller | JR East / J-TREC published specifications |
| Running resistance | JR EMU formula (1.65+0.0247V)Wm + (0.78+0.0028V)Wt + (0.028+0.0078(n−1))V² [kgf] |
| Curve resistance 800/R, curve speed from 105 mm cant + 60 mm deficiency, 1067 mm gauge | JIS / JR practice |
| D-ATC one-step brake pattern, TASC platform stop, ±35 cm platform-door tolerance, doors interlock | JR East Yamanote operating practice |
| Timetable | Generated kinematically per segment with JR-style 5 s rounding; full loop ≈ 61–64 min like the real service |

Not yet real (marked in code): vertical profile is inferred from OSM structure tags (viaduct +7 m, embankment +4 m,
tunnel −9 m) instead of a DEM; platform side defaults to "island between the loops" (right for outer loop) and can be
overridden per station with `doorSide` in the data; AI trains run a fixed 4-minute headway rather than the published
timetable; the 3D train and stations are procedural stand-ins for future photogrammetry / licensed models.

## Run

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # production build in dist/
npm run data:fetch   # re-download track + stations from Overpass and rebuild the route files
npm run data:buildings && node scripts/filter-buildings.mjs   # buildings along the line (resumable)
```

## Controls (ワンハンドルマスコン)

| Key | Action |
|---|---|
| ↑ / W | notch up toward P5 |
| ↓ / S | notch down toward B8, then EB |
| Space | Emergency brake (latched until stopped) |
| N | Neutral |
| Enter | Open / close doors (traction is inhibited until doors are closed) |
| T | TASC auto-stop on/off (real Yamanote E235 have TASC) |
| H | Horn |
| 1–5 | Cab / chase / trackside / orbit / map camera |
| P | Pause, F ×4 time, ? hide help |

Scoring per station: S (±35 cm) 100 · A (≤1 m) 80 · B (≤3 m) 50 · C (≤10 m) 20 · D 0, minus 1 point per 10 s late.
Moving with doors open triggers EB and −50.

## Architecture

```
scripts/           Overpass download + route assembly (Node, no deps)
public/data/       yamanote_outer.json / yamanote_inner.json / buildings.json
src/core/geo.ts    WGS84 → local ENU metres
src/core/track.ts  arc-length track (2 m samples), curvature, grade, speed limits, stations
src/core/rollingStock.ts   vehicle spec sheet (E235-0)
src/core/physics.ts        traction curve, blended brake with build-up lag, resistances, adhesion
src/core/atc.ts            D-ATC pattern + TASC controller
src/core/schedule.ts       timetable generator
src/core/game.ts           session: doors, arrivals, scoring, AI traffic, train-ahead spacing
src/render/world.ts        rails/ballast/sleepers/catenary/viaducts/platforms/buildings/sky
src/render/trainMesh.ts    articulated 11-car model with procedural livery textures
src/ui/hud.ts              TIMS-style cab display and speedometer
src/ui/audio.ts            procedural VVVF / rolling / brake / chime audio
src/main.ts                loop (240 Hz physics), cameras, input
```

## Roadmap to a sellable product

1. Elevation: GSI 5 m DEM (国土地理院) for the real vertical profile.
2. All JR East Tokyo lines + private railways from OSM relations (the pipeline is line-agnostic).
3. Real timetables from the Public Transportation Open Data Center (ODPT) API, incl. live delays.
4. Licensed 3D rolling stock and station models; photogrammetry facades along the line.
5. Multiplayer dispatch (Cloudflare Durable Objects) and a scenario editor.

Map data © OpenStreetMap contributors, ODbL. Not affiliated with JR East.
