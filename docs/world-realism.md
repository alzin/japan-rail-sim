# World realism update

The first detailed corridor follows the bundled OpenStreetMap railway and building footprints from Shinagawa to Osaki, with a 150 m approach at either end. Building floor bands, mullions and rooftop equipment are limited to footprints within 135 m of this corridor. Recessed facade shading, varied window occupancy, ballast tint and train-receiving track shadows apply across the route.

Close infrastructure includes concrete cable covers, drainage channels and grates, galvanized cabinets, chain-link fencing off platforms and viaducts, and small shoulder vegetation. These are procedural railway details, not an inventory of photographed real objects.

The urban terrain uses a bounded 512 × 512 procedural mineral-grain texture at 1.5 m world scale, subtle world-space tint variation and localized soil discoloration along ballast shoulders. Large photographic asphalt features are no longer tiled across bare ground. Grass remains limited to mapped parks and trackside vegetation. Platforms, screen-door bases and passenger feet share a 1.274 m height above the route datum: 0.174 m railhead plus 1.1 m platform height.

## Station sources and accuracy

The official [JR East Shinagawa station map and platform guide](https://www.jreast.co.jp/estation/stations/788.html) identifies platform 3 for outer-loop Yamanote trains and platform 1 for inner-loop trains. The [JR East Osaki station map](https://www.jreast.co.jp/estation/stations/319.html) provides the station's north/south circulation arrangement. These sources informed platform signage and the different concourse rhythms at these two stations. Sources inspected 29 September 2026.

Station canopy profiles, dimensions, access structures and roof detail remain procedural interpretations. The rest of the route retains a generalized island-platform model. The scene does not yet reproduce the surveyed layout of every neighboring line/platform, exact building architecture, construction changes or named landmark models. OSM geography provides the spatial identity; this is not a photogrammetry or photographic reconstruction.

## Activity and lighting

`World.updateActivity(dt, state)` takes current simulation state. Platform leaves slide only for a service on the matching loop and station whose front is within 1.8 m of the stop marker. Waiting passengers are instanced; alighting precedes boarding, and boarding passengers disappear after crossing the open doorway. This animation does not alter passenger counts or simulation rules. Nearby road cars follow the existing OSM road geometries; their local decorative movement is not an intersection traffic simulation.

Night removes the daylight sky and reduces environment fill. Window patterns mix warm and cool occupancy levels with per-building UV offsets. Station strip materials brighten and a pool of at most six non-shadowed local lights follows the nearest platform positions. Distant stations create no local light allocations.

`World.setQuality('high' | 'balanced' | 'low')` configures 2048/1024/512 sun shadows, 6/4/2 station lights, and activity view distance. High enables restrained linear-HDR bloom only at twilight/night (night factor above 0.1), avoiding daylight sky washout; balanced retains SMAA without bloom; low disables both passes. PCF shadow maps replace the removed PCFSoft mode. Simulation traffic density and physics are independent of the rendering preset.

Building wall and roof chunks stop drawing beyond 3.8 km horizontally, with additional allowance for unusually large geometry bounds. This is beyond the opaque fog range and keeps the neighborhood stable when switching to the elevated map camera. Daylight skips the station-light search; nighttime reuses its candidate list.

## Validation

`npm run build` validates the integration. `node --experimental-transform-types tests/world-activity.mjs` checks matching platform alignment, misalignment rejection, loop isolation, player and AI door sources, boarding completion and the local light budget. Browser rendering and measured frame performance are documented with the full implementation playtest.
