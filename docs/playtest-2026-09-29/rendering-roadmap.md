# Rendering roadmap — 29 September 2026

Goal: make the simulator feel like a live camera watching real trains. Build one polished station and a 1–2 km approach first, then expand that standard across the route.

The browser review found flat, repeated façades and ground surfaces, plus persistent HUD overlays in exterior cameras. The following implementation findings come from source inspection. Performance concerns below are hypotheses to profile, not measured FPS results. Line references use repository-relative paths.

## 1. Ground the train in the scene

**Confirmed:** Train meshes never enable `castShadow` or `receiveShadow`. Opaque hull, doors and wheels therefore neither cast train shadows nor receive station/building shadows. Steel, paint and glass also override the world environment with a static 256 × 128 procedural sky/ground gradient.

Evidence: `src/render/train/carBuilder.ts:39–74`; `src/render/train/materials.ts:40–47,81–96`; world HDR environment at `src/render/world.ts:151–155`.

Enable appropriate opaque train shadows, tune contact shadows under bogies, and connect materials to the scene environment. Add selective local reflection probes only where their visual benefit justifies their cost. Calibrate roughness and exposure against consistent reference images before adding stronger postprocessing.

**Acceptance:** In matching daylight, canopy and dusk views, the train casts a grounded silhouette; canopy shadows cross its body; metal and glass respond consistently to the scene lighting. No persistent bright daytime reflection remains on a night train.

## 2. Preserve wheel contact through curves

**Confirmed:** The entire car, including fixed bogies and wheels, rolls by inferred cant up to approximately 5.6°. Rail geometry does not bank: lateral rail offsets retain the same vertical height. Bogie frames are baked into the body and cannot yaw independently.

Evidence: `src/render/trainMesh.ts:103–117`; `src/render/world/geom.ts:53`; `src/render/train/underframe.ts:17–24`.

Use a shared banked track frame for rails and vehicle placement. Articulate bogies independently and apply suspension motion to the car body above them. Keep pantograph contact consistent with overhead wire geometry.

**Acceptance:** Close exterior shots on straight track, tight curves and grade transitions show both wheelsets resting on the railheads, with no obvious wheel hovering or penetration. Bogies follow the track while the body moves plausibly above them.

## 3. Give the first corridor a specific identity

**Confirmed:** Stations share a 230 m island-platform, canopy and overpass template. Buildings are extruded footprints with four randomly selected flat window patterns; terrain uses broad procedural surface treatment. These limitations align with the browser's repeated façades and flat ground.

Evidence: `src/render/world/stations.ts:101–154`; `src/render/world/buildings.ts:15–20,60–115`; `src/render/world/terrain.ts:24–64`.

Create accurate station roofs, platform arrangements, recognizable neighboring buildings, recessed windows, rooftop equipment and trackside details. Add controlled material variation: drainage, cable runs, stains, weeds, rail polishing and ballast boundaries. Spend detail where the cab and trackside cameras actually see it.

**Acceptance:** The selected station and approach are recognizable without the HUD or station title. Close surfaces have credible depth and scale; obvious texture repetition and large undifferentiated ground patches no longer dominate the view.

## 4. Make the world respond to service activity

**Confirmed:** Platform screen doors are static instances. AI trains always use low detail, including static doors/wheels and unlit lamp lenses, even at close range.

Evidence: `src/render/world/stations.ts:130–149`; `src/main.ts:43,99–101`; `src/render/train/carBuilder.ts:35–41,50–51,60–62`.

Synchronize platform and train doors; restore nearby AI lighting and animation. Add modest passenger queues, boarding activity and street motion after the station geometry is reliable.

**Acceptance:** A complete arrival, dwell and departure looks coherent from trackside: matching door states, visible service activity, correct lamp states and no conspicuous close-range animation omissions.

## 5. Support a clean live-camera presentation

The exterior-camera HUD remained visible in browser testing. Provide a discoverable HUD toggle, independent camera controls, adjustable field of view and stable trackside framing. Preserve a clear way to restore driving instruments.

Evidence: camera modes and switching at `src/main.ts:51–55,112–134`.

**Acceptance:** A user can record an unobstructed train pass using ordinary controls, adjust framing, and return to driving without restarting.

## 6. Establish performance headroom before expanding detail

**Confirmed code costs, not measured FPS:** Startup constructs 30 AI trains synchronously. All AI car transforms update every frame, with temporary vector/matrix allocation. Multi-material merged meshes still have material groups.

Evidence: `src/core/game.ts:54–65`; `src/main.ts:37–46,101,146`; `src/render/trainMesh.ts:103–113`; `src/render/train/geom.ts:28–34`.

Measure startup, frame-time distribution, draw calls and GPU cost on agreed target hardware. Then introduce shared geometry, distance-based detail/update frequency and allocation reuse where profiling supports them.

**Acceptance:** Record repeatable baseline and upgraded-corridor measurements at the same viewport, camera, traffic and lighting. The richer scene meets the agreed frame-time budget without distracting stalls or detail transitions.
