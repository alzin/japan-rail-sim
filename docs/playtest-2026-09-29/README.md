# Browser playtest — 29 September 2026

**Historical baseline:** this report describes revision `e6541ec` before the subsequent implementation. The preserved reproduction harness intentionally asserts the old bugs and is not a current regression suite. Run `npm test` for the updated simulator; see `docs/world-realism.md` for the new scene features and accuracy limits.

The simulator already supports a complete driving segment, but its current presentation reads as a procedural railway model. The largest improvements toward a convincing live train view are consistent lighting on the train, recognizable station surroundings, believable traffic and station activity, and unobstructed camera presentation.

Tested local revision `e6541ec` in Chrome on Windows through ordinary browser controls. Desktop viewport: 1920 × 959. Responsive check: 390 × 844, then restored. No application source was changed. Review artifacts and a reproducible core diagnostic harness are saved in this directory.

## What was exercised

- Default Shinagawa 07:00 start, door interlock, departure, traction and braking.
- All five cameras: cab, chase, trackside, orbit and map; orbit wheel input; help toggle.
- Shinagawa → Osaki with TASC and ×4 time: successful S-grade stop, +100 points, reported arrival 1 second early. Opened doors after stopping and returned to ×1.
- Yoyogi 20:00 start, untouched controls, night cab/exterior rendering and pause.
- Narrow-screen HUD layout.
- Production build and browser console review.

`npm run build` passed. No application errors appeared in the retrieved console logs; Three.js warned that `PCFSoftShadowMap` is removed and falls back to `PCFShadowMap`. The first start briefly delayed browser interaction, then the session recovered and completed the route segment. This review did not capture a GPU trace or frame-time distribution, so it makes no quantified FPS or GPU-bottleneck claim. Audio implementation was inspected; perceived audio quality was not assessed by listening. This is a sampled route review, not a full-loop or cross-browser certification.

## Functional findings, in priority order

### P1 — Starting a service can move the train and punish the user without input

**Browser-confirmed:** Select Yoyogi and 20:00, click Start driving, touch nothing. The train begins in neutral with doors open on an approximately −11.1‰ grade. By 20:00:21 it has moved roughly 2 m, emergency brake is latched, and the score is **−600**.

The spawn has no holding brake. The moving-with-open-doors penalty is deducted at every qualifying physics step. Initialize a safe stopped state and charge each incident once. Acceptance: every station start remains stationary until a valid departure; one event produces one penalty.

Owner: `src/core/game.ts:29–36,141` and holding behavior in `src/core/physics.ts`.

![Yoyogi after no driving input: emergency brake and −600 score](09-yoyogi-idle-penalty.png)

### P1 — AI traffic can occupy the player's train

**Core reproduction, not browser-observed:** Hold the player at Shinagawa with B8. Around 108 simulated seconds, a following AI train enters the player's occupied length at roughly 65 km/h. AI movement follows station and speed targets but does not check other trains' occupancy.

Give every train shared occupancy and braking authority. Acceptance: a stationary player blocks following services; no train lengths overlap through arrival, dwell and departure.

Owner: `src/core/game.ts:70–83`. See `core-reproductions.mjs` for the sampled test setup and exact outputs.

### P1 — TASC can weaken the driver's requested braking

**Core reproduction, not browser-observed:** With TASC engaged 300 m before the stop at 64.8 km/h, B8 is replaced by B4 on the next step. `driverOverride` is initialized but never assigned by input handling.

Separate driver handle demand from the applied automatic brake; preserve the stronger demand and emergency braking. Acceptance: automatic station stopping never reduces a stronger manual brake request.

Owner: `src/core/game.ts:21,113` and `src/main.ts` input handling.

### P2 — Orbit zoom also changes the controller

**Browser-confirmed:** Press 4, press N, then scroll down over the scene. The camera zooms and the controller changes from N to B1. The wheel handler is attached globally.

Scope wheel notching to an explicit controller region and keep camera inputs independent. Acceptance: zooming at any speed never changes traction or braking.

Owner: `src/main.ts:79`. Evidence: `03-orbit-wheel.png`.

### P2 — A missed station has no useful recovery

**Core reproduction, not browser-observed:** Stop 70 m beyond the target mark. No arrival is registered, the distance wraps to about 34.47 km, and the same station remains the target without an overrun warning.

Use signed stop distance and an explicit recovery flow: reposition/retry, controlled reverse where supported, or skip with an explained penalty. Acceptance: a user can recover from a missed stop without reloading the app.

Owner: `src/core/game.ts:50,118–121` and HUD distance formatting.

## Improvements with the greatest effect on realism

1. **Train lighting and contact.** Source review found no train mesh shadow flags, plus private static sky-gradient reflections overriding the world environment. Enable suitable cast/receive shadows, match reflections and roughness to the scene, and fix wheel/rail contact on banked curves. Night views especially expose the difference between bright train roofs and dark surroundings.
2. **One recognizable corridor.** Buildings and stations visibly repeat. Build a detailed Shinagawa–Osaki reference segment with accurate platform/canopy shapes, nearby landmarks, recessed façades, rooftop equipment, fencing, drainage, ballast transitions and restrained surface wear. Judge the same views at morning, noon and night before expanding.
3. **A working station scene.** Add synchronized platform/train doors, nearby AI lights and animations, passenger queues and boarding. Source review confirms platform doors are static and nearby AI keeps static low-detail doors/wheels. Passing trains and dwell activity should tell the same story as the simulation state.
4. **Driver and observer presentation.** Exterior cameras retain the full driving dashboard; hiding help does not hide instruments. Add a clean observer mode, optional automatic driving, stable trackside viewpoints, adjustable lens/FOV and a discoverable HUD toggle. In driver mode, put working instruments into the existing cab screens and add clear departure/arrival guidance.
5. **Night lighting and sound perspective.** Night windows currently read as repeated bright rectangles. Introduce varied window interiors, localized station/street lighting and convincing train head/tail lights. Assess real recordings or carefully layered motor, rail-joint, braking and station ambience with different cab and trackside mixes; audio quality still needs a listening pass.
6. **Performance budget.** Profile startup, frame times and draw calls before richer assets are added. Source review identified synchronous creation of 30 AI trains and updates of all cars every frame. Use shared geometry, distance-based detail/update rates and allocation reuse where measurements justify them.

Detailed implementation evidence and acceptance criteria are in [rendering-roadmap.md](rendering-roadmap.md).

![Exterior view showing repeated buildings, ground treatment and persistent HUD](03-orbit-wheel.png)

## Usability and scope notes

- The initial screen explains source data but does not guide the first departure. A short sequence—hold brake, close doors, await interlock, release brake, apply power—would make the first minute easier.
- The 390 × 844 check clips and overlaps the dashboard and offers no touch driving controls. The README explicitly targets desktop keyboard play, so treat mobile driving as a product expansion requirement. At minimum, provide a readable narrow-screen layout and a clear supported-device message.
- The map camera lacks useful station/player labels and mainly exposes the narrow scenery corridor. An operational route map would better support driving; the current overhead camera is useful for inspection.
- Traffic is generated from a fixed headway and kinematic timetable. Geographic data is real, but train positions are not connected to a live service feed. Keep this distinction clear if a future observer mode uses “live” branding.

![Narrow-screen HUD overlap](07-mobile.png)

Recommended sequence: correct service/controls defects → establish repeatable performance measurements → fix train lighting/contact → complete one detailed station and approach → add service activity and observer presentation → expand the route.

## Reproduction artifacts

On the original `e6541ec` revision, run `node --experimental-transform-types docs/playtest-2026-09-29/core-reproductions.mjs` with Node 24 to print the original defect results. These are historical defect reproductions and intentionally do not pass after the fixes. Run `npm test` on the current code. The harness does not change application sources.

Screenshots are numbered in capture order. `01-cab.png` shows the initial traction interlock; `02-orbit.png` shows the departure exterior; `03-orbit-wheel.png` captures B1 after camera scrolling; `04-trackside.png` and `05-map.png` capture the other camera views; `06-osaki-stop.png` shows the stopped service with doors opening; `08-yoyogi-night.png` shows initial night movement; `09-yoyogi-idle-penalty.png` records the eventual penalty; `10-night-exterior.png` shows night materials.
