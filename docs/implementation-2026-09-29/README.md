# Simulator improvements — 29 September 2026

This update implements the simulation, presentation and rendering improvements identified in the [original browser review](../playtest-2026-09-29/README.md). Changes are local; the public site has not been deployed.

## Implemented

- **Reliable service operation:** holding brake at every start, one penalty per open-door incident, shared train occupancy, stronger manual/EB demand preserved during TASC, and signed missed-stop recovery. A held power handle must return to neutral after an assisted stop.
- **Automatic observer service:** the same physics and occupancy rules drive departures, approaches, stops and dwell cycles. Clean interface toggle, five camera modes, adjustable field of view and stable trackside passes are available from the toolbar.
- **Train detail:** scene-based reflections and shadows, hollow interiors with seats and passengers, independent bogie orientation and wheel contact, body suspension, nearby AI door/wheel/lamp animation, and working cab instruments. Both cab and HUD retain the correct recovery target and show overruns.
- **A more active route:** synchronized platform screen doors, passenger queues/boarding/alighting, street vehicles, varied night windows, localized platform lighting, and extra Shinagawa–Osaki facade, roof and trackside detail. Shared platform/railhead dimensions align passengers and door thresholds.
- **Usability:** departure guidance, compact optional service details, touch controls, labeled geographic map, separate orbit zoom and train notching, and emergency-brake keyboard priority after button interaction. Background tabs pause the simulation.
- **Performance and recovery:** staged startup, geometry sharing, distance-dependent AI detail/update rate, building culling, three rendering presets, optional frame/CPU/GPU/draw diagnostics, and a visible WebGL context-recovery path.
- **Sound perspective:** separate cab filtering and exterior attenuation/panning, a restrained station/city ambience layer and nearby AI rolling sources.

## Verification

`npm test`, `npm run build` and `git diff --check` passed. The final cab adjustment also passed a dedicated geometry test with 27 unobstructed sightlines from the driver's eye to the display surfaces.

The regression suite covers all 30 safe station starts, TASC/manual brake arbitration, door interlocks, missed-stop recovery, occupied train lengths, loop wrapping, automatic station stops, platform activity, train contact geometry, instrument formatting and shared-resource disposal. The extended automatic-service run completed 31 stops across a full circuit, all graded S, with a maximum stop error of **0.266 m** and no occupied-length overlap in the tested run.

Browser checks used Chrome on Windows at **1920 × 959** and **390 × 844**, through the actual controls:

- Automatic Shinagawa departure and arrivals through Osaki, Gotanda, Meguro and Ebisu; Osaki showed S and +100 points.
- Pause, manual/observer switching, all camera modes, clean-view hide/restore, orbit wheel isolation, and mobile brake controls. A final manual departure reached 42 km/h, and Space correctly latched EB with the Power button still focused.
- Yoyogi at 20:00 remained at 0 km/h in neutral, doors open, applied B8, score 0 after 39 simulated seconds. The original build rolled and repeatedly deducted points.
- Night cab instruments and exterior lighting; browser console inspection found no application errors. One driver shader floating-point precision warning remains. Noon High-preset testing exposed sky bloom washout; bloom is now restricted to twilight/night, preserving daylight contrast.

Desktop Balanced observations during the moving service ranged from **32–55 FPS** across the sampled cameras (737–1,977 draws, roughly 1.1–3.7 million rendered triangles). These are short local observations, not a controlled hardware benchmark or a guaranteed frame-rate floor. The route-map camera was the slowest sampled view. Diagnostics are available in Settings for repeatable measurements at a fixed camera, viewport, quality and lighting. The original review did not record comparable performance measurements, so no numerical before/after speedup is claimed.

## Fidelity limits

The geography is mapped; architecture remains procedural. Added station variations and corridor detailing are not surveyed replicas of Shinagawa/Osaki or photographic landmark models. The train assets and people are procedural, and audio remains synthesized; a listening review and recorded E235 audio are still future work. Traffic is simulated, with no live railway feed. See [world sources and accuracy](../world-realism.md).

Further progress toward a photographic live-camera appearance requires authored station/landmark assets and calibrated material references. This update improves the operational foundation and scene presentation without claiming that remaining asset work is complete.

## Browser evidence

![Final observer view at Shinagawa](07-final-observer.png)
![Final cab with all instrument rows visible](06-final-cab.png)
![Labeled operating map](01-route-map.png)
![Unobstructed exterior view](02-clean-follow.png)
![Responsive driving controls](03-mobile-controls.png)
![Safe night start with live cab instruments](04-night-cab-hold.png)
![Localized night lighting](05-night-exterior.png)
