/**
 * Actual route / stock regression checks at the application's native 240 Hz.
 * Run: node --experimental-transform-types tests/simulation-regressions.mjs
 * Set SIM_FULL_LOOP=1 to drive all 30 stations plus the first stop of the next lap.
 * No browser, network, fake route, or historical reproduction edits are involved.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (/^\.{1,2}\//.test(specifier) && context.parentURL?.endsWith('.ts') && !specifier.endsWith('.ts')) specifier += '.ts';
  return nextResolve(specifier, context);
} });
const { Game } = await import('../src/core/game.ts');
const { Track } = await import('../src/core/track.ts');
const { E235 } = await import('../src/core/rollingStock.ts');
const { serviceTarget } = await import('../src/ui/serviceTarget.ts');
const route = name => new Track(JSON.parse(readFileSync(new URL(`../public/data/${name}.json`, import.meta.url), 'utf8')));
const outer = route('yamanote_outer'), inner = route('yamanote_inner');
const FIXED = 1 / 240;
const run = (station = 'Shinagawa', clock = 7 * 3600) => new Game(outer, inner, E235, outer.stations.findIndex(s => s.nameEn === station), clock);
const advance = (game, seconds, check) => { for (let i = 0; i < seconds * 240; i++) { game.step(FIXED); check?.(); } };
const checkOccupancy = game => {
  for (const loop of ['outer', 'inner']) {
    const track = loop === 'outer' ? outer : inner;
    const trains = [...game.ai.filter(t => t.loop === loop), ...(loop === 'outer' ? [game.train] : [])].sort((a, b) => a.s - b.s);
    if (trains.length < 2) continue;
    for (let i = 0; i < trains.length; i++) {
      const current = trains[i], next = trains[(i + 1) % trains.length];
      assert.ok(track.distanceForward(current.s, next.s) >= next.lengthM, `Overlapping ${loop} trains at ${game.clock}: ${current.s}, ${next.s}`);
    }
  }
};

{
  const game = run();
  for (const loop of ['outer', 'inner']) {
    const track = loop === 'outer' ? outer : inner;
    track.stations.forEach((station, index) => assert.equal(game.platformSide(index, loop), station.doorSide ?? 'right', `${loop} ${station.nameEn} must open toward its platform`));
  }
  const station = inner.stations[0], original = station.doorSide;
  try { station.doorSide = 'left'; assert.equal(game.platformSide(0, 'inner'), 'left', 'Station-specific platform side must override the default'); }
  finally { if (original === undefined) delete station.doorSide; else station.doorSide = original; }
}
console.log('PASS: doors face the island on both travel directions and respect station overrides');

// Every real platform grade must hold without user input, including the failing Yoyogi start.
for (const station of outer.stations) {
  const game = run(station.nameEn, 20 * 3600); game.ai = [];
  const start = game.train.s;
  advance(game, 5);
  game.setDoors(false); advance(game, 5);
  assert.equal(game.train.s, start, `${station.nameEn} rolled on its grade`);
  assert.equal(game.train.v, 0); assert.equal(game.score, 0); assert.equal(game.train.ebLatched, false);
}
console.log('PASS: all 30 station starts hold on their actual grades');

{
  const game = run(); game.ai = [];
  game.train.v = 2;
  advance(game, 8);
  assert.equal(game.score, -50, 'An open-door incident is charged once');
  assert.equal(game.train.v, 0);
  assert.equal(game.train.ebLatched, true);
}
console.log('PASS: emergency open-door incident has one penalty');

{
  const game = run(); game.ai = []; game.doors = 'closed'; game.atStation = false;
  game.atc.tascEnabled = true; game.atc.tascEngaged = true;
  game.train.s = outer.wrap(game.stopMark(game.nextEntry.stationIndex) - 300);
  game.train.v = 18; game.train.setNotch(-8);
  game.step(FIXED);
  assert.equal(game.train.notch, -8); assert.equal(game.train.appliedNotch, -8);
  assert.ok(game.driverOverride);
  game.train.setNotch(-9); advance(game, 1);
  assert.equal(game.train.appliedNotch, -9);
}
console.log('PASS: TASC preserves B8 and emergency braking');

{
  const game = run(); game.ai = []; game.doors = 'closed'; game.atStation = false;
  game.atc.tascEnabled = true;
  game.train.s = outer.wrap(game.stopMark(game.nextEntry.stationIndex) - 300);
  game.train.v = 18; game.train.setNotch(5);
  for (let i = 0; i < 90 * 240 && !game.atStation; i++) game.step(FIXED);
  assert.equal(game.train.notch, 5, 'Automatic braking must not rewrite the handle');
  assert.equal(game.atStation, true, 'TASC must suppress held traction through the stop');
  assert.ok(Math.abs(game.results[0].errorM) <= game.stopTolerance);
  advance(game, 10); assert.equal(game.train.v, 0, 'An unchanged P5 handle must not restart after automatic arrival');
  game.train.setNotch(0); game.step(FIXED); game.train.setNotch(5); advance(game, 5);
  assert.ok(game.train.v > .5, 'A fresh departure demand must release the station hold');
}
console.log('PASS: TASC suppresses traction through a stop while preserving the manual lever');

{
  const normal = run(), fast = run(); normal.ai = []; fast.ai = [];
  normal.autoDrive = true; fast.autoDrive = true; fast.timeScale = 4;
  advance(normal, 80); advance(fast, 20);
  assert.ok(Math.abs(normal.train.s - fast.train.s) < 1e-8);
  assert.ok(Math.abs(normal.train.v - fast.train.v) < 1e-8);
}
console.log('PASS: ×4 time preserves the same 240 Hz dynamics');

{
  const game = run(); game.ai = []; game.doors = 'closed'; game.atStation = false;
  const station = game.nextEntry.stationIndex;
  game.train.s = outer.wrap(game.stopMark(station) + 70); game.train.setNotch(-8);
  advance(game, 1);
  assert.ok(Math.abs(game.signedDistToNextStop() + 70) < .01); assert.equal(game.missedStop, true);
  game.setDoors(true); assert.equal(game.doors, 'closed', 'Must not open doors off-platform');
  game.train.v = 1; assert.equal(game.recoverMissedStop(), false);
  game.train.v = 0;
  game.ai.push({ s: game.stopMark(station), v: 0, lengthM: 220, loop: 'outer', nextStop: station, dwellLeft: 40, id: 'occupied-platform' });
  const beforeRecovery = game.train.s;
  assert.equal(game.recoverMissedStop(), false); assert.equal(game.train.s, beforeRecovery);
  game.ai = []; assert.equal(game.recoverMissedStop(), true);
  assert.equal(game.train.s, game.stopMark(station)); assert.equal(game.stoppedAtIndex, station);
  assert.equal(game.doorSide, game.platformSide(station, 'outer'));
  assert.equal(game.score, -25); assert.equal(game.recoverMissedStop(), false);
  game.setDoors(true); assert.equal(game.doors, 'opening');
}
console.log('PASS: signed overrun, stopped recovery, actual station index and door alignment');

{
  const game = run(); game.ai = []; game.doors = 'closed'; game.atStation = false;
  const missedStation = game.nextEntry.stationIndex;
  game.train.s = outer.wrap(game.stopMark(missedStation) + 4); game.train.setNotch(-8);
  advance(game, 1);
  assert.equal(game.atStation, true); assert.equal(game.missedStop, true);
  assert.equal(serviceTarget(game).station, outer.stations[missedStation], 'Cab and HUD must retain the misaligned arrival station');
  assert.ok(Math.abs(serviceTarget(game).distanceM + 4) < .01, 'The pending recovery must show a signed overrun');
  const followingStation = game.nextEntry.stationIndex;
  assert.notEqual(followingStation, missedStation, 'Fixture must exercise an already-advanced timetable');
  assert.equal(game.recoverMissedStop(), true);
  const recoveredTarget = serviceTarget(game);
  assert.equal(recoveredTarget.station, outer.stations[followingStation], 'Successful recovery must restore the next service target');
  assert.ok(recoveredTarget.distanceM > 0);
  game.train.setNotch(0); game.step(FIXED); game.train.setNotch(5); advance(game, 5);
  assert.equal(game.atStation, false);
  assert.equal(serviceTarget(game).station, outer.stations[followingStation]);
  assert.ok(serviceTarget(game).distanceM > 0 && serviceTarget(game).distanceM < recoveredTarget.distanceM, 'Departure must count down toward the following station');
}
console.log('PASS: shared cab/HUD target keeps signed platform recovery and advances after recovery/departure');

{
  const game = run();
  advance(game, 600, () => checkOccupancy(game));
  assert.equal(game.train.v, 0);
}
console.log('PASS: ten minutes of traffic respects the parked player and all AI occupied lengths');

{
  const game = run(); game.ai = [];
  game.train.s = 10; game.atStation = false; game.doors = 'closed'; game.train.setNotch(-8);
  game.ai.push({ s: outer.length - 250, v: 15, lengthM: 220, loop: 'outer', nextStop: 0, dwellLeft: 0, id: 'seam-follower' });
  advance(game, 20, () => checkOccupancy(game));
}
console.log('PASS: traffic clearance remains safe through the loop seam');

{
  const game = run(); game.autoDrive = true;
  const targetStops = process.env.SIM_FULL_LOOP ? outer.stations.length + 1 : 3;
  let maximumSpeed = 0;
  for (let i = 0; i < (targetStops > 3 ? 7200 : 900) * 240 && game.results.length < targetStops; i++) {
    game.step(FIXED); maximumSpeed = Math.max(maximumSpeed, game.train.v); checkOccupancy(game);
  }
  console.log('Autodrive:', { stops: game.results.length, maximumStopErrorM: Math.max(...game.results.map(r => Math.abs(r.errorM))), elapsedSec: game.clock - 7 * 3600 });
  assert.ok(maximumSpeed > 10); assert.equal(game.results.length, targetStops);
  assert.ok(game.results.every(r => Math.abs(r.errorM) <= game.stopTolerance));
  assert.equal(game.missedStop, false); assert.equal(game.train.ebLatched, false);
}
console.log('PASS: automatic departure, platform stops and dwell cycles with traffic');
