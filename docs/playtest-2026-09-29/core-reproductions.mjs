/**
 * Read-only core reproductions; these are not browser observations.
 * Run from the repository root with Node 24 and the installed project deps:
 *   node --experimental-transform-types docs/playtest-2026-09-29/core-reproductions.mjs
 * No downloads, network calls, application edits, or generated files.
 * Each case loads the actual Game / Track classes and bundled route JSON.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// Application imports use Vite-style extensionless relative TypeScript paths.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../'))
      && context.parentURL?.endsWith('.ts')
      && !specifier.endsWith('.ts')) specifier += '.ts';
    return nextResolve(specifier, context);
  },
});

const { Game } = await import('../../src/core/game.ts');
const { Track } = await import('../../src/core/track.ts');
const { E235 } = await import('../../src/core/rollingStock.ts');
const readRoute = name => JSON.parse(readFileSync(new URL(`../../public/data/${name}.json`, import.meta.url), 'utf8'));
const outer = new Track(readRoute('yamanote_outer'));
const inner = new Track(readRoute('yamanote_inner'));
const FIXED = 1 / 240;
const stationIndex = name => {
  const i = outer.stations.findIndex(station => station.nameEn === name);
  assert.ok(i >= 0, `Missing station: ${name}`);
  return i;
};
const newRun = (station = 'Shinagawa', clock = 7 * 3600) => new Game(outer, inner, E235, stationIndex(station), clock);
const print = result => console.log(JSON.stringify({ source: 'core simulation, not browser', ...result }));

// Controlled approach fixture: engaged TASC should preserve stronger driver B8.
{
  const game = newRun();
  game.ai = [];
  game.doors = 'closed';
  game.atStation = false;
  game.atc.tascEnabled = true;
  game.train.s = outer.wrap(game.stopMark(game.nextEntry.stationIndex) - 300);
  game.train.v = 18;
  game.atc.tascEngaged = true;
  game.train.setNotch(-8);
  game.step(FIXED);
  assert.equal(game.train.notch, -4);
  print({ case: 'TASC overwrites manual B8', fixture: '300 m before Osaki at 64.8 km/h; no AI', stepSeconds: FIXED, requestedNotch: -8, actualNotch: game.train.notch, tascEngaged: game.atc.tascEngaged, driverOverride: game.driverOverride });
}

// Controlled missed-stop fixture: park 70 m beyond the scheduled Osaki mark.
{
  const game = newRun();
  game.ai = [];
  game.doors = 'closed';
  game.atStation = false;
  game.train.s = outer.wrap(game.stopMark(game.nextEntry.stationIndex) + 70);
  game.train.setNotch(-8);
  for (let i = 0; i < 240; i++) game.step(FIXED);
  assert.equal(game.atStation, false);
  assert.equal(game.results.length, 0);
  assert.ok(Math.abs(game.distToNextStop() - (outer.length - 70)) < 0.01);
  print({ case: '70 m station overrun', simulatedSeconds: 1, nextStation: game.nextStation.nameEn, distanceToNextM: game.distToNextStop(), atStation: game.atStation, arrivalResults: game.results.length, message: game.message });
}

// Ordinary parked start; AI remains active. Only driver action is applying B8.
// Same-track train bodies overlap when the AI front lies within player-length
// plus AI-length forward of the player's tail, accounting for loop wrapping.
{
  const game = newRun();
  game.train.setNotch(-8);
  let overlap = null;
  for (let step = 0; step < 600 * 240; step++) {
    game.step(FIXED);
    const ai = game.ai.find(train => train.loop === 'outer'
      && outer.distanceForward(game.train.s - game.train.lengthM, train.s) < game.train.lengthM + train.lengthM);
    if (ai) {
      overlap = { elapsedSeconds: (step + 1) * FIXED, aiId: ai.id, aiSpeedMps: ai.v, aiFrontDistanceForwardFromPlayerM: outer.distanceForward(game.train.s, ai.s), playerSpeedMps: game.train.v, aiNextStation: outer.stations[ai.nextStop].nameEn };
      break;
    }
  }
  assert.ok(overlap, 'Expected observed AI/player overlap within ten minutes');
  assert.ok(overlap.elapsedSeconds > 100 && overlap.elapsedSeconds < 120);
  print({ case: 'AI overlaps parked player', stepSeconds: FIXED, ...overlap });
}

// Ordinary Yoyogi starts: no control inputs, real 240 Hz application timestep.
for (const hour of [7, 20]) {
  const game = newRun('Yoyogi', hour * 3600);
  for (let i = 0; i < 20 * 240; i++) game.step(FIXED);
  assert.ok(game.score < 0);
  assert.equal(game.train.ebLatched, true);
  print({ case: 'Yoyogi hands-off start penalty', startHour: hour, simulatedSeconds: 20, stepSeconds: FIXED, score: game.score, speedMps: game.train.v, distanceTravelledM: game.train.odometer, emergencyBrakeLatched: game.train.ebLatched });
}

/* Recorded stdout, Node v24.18.1, 2026-09-29; exit code 0:
{"source":"core simulation, not browser","case":"TASC overwrites manual B8","fixture":"300 m before Osaki at 64.8 km/h; no AI","stepSeconds":0.004166666666666667,"requestedNotch":-8,"actualNotch":-4,"tascEngaged":true,"driverOverride":false}
{"source":"core simulation, not browser","case":"70 m station overrun","simulatedSeconds":1,"nextStation":"Osaki","distanceToNextM":34473.30295837436,"atStation":false,"arrivalResults":0,"message":""}
{"source":"core simulation, not browser","case":"AI overlaps parked player","stepSeconds":0.004166666666666667,"elapsedSeconds":108.22083333333333,"aiId":"outer-14","aiSpeedMps":18.14652777777773,"aiFrontDistanceForwardFromPlayerM":34323.376158991225,"playerSpeedMps":0,"aiNextStation":"Shinagawa"}
{"source":"core simulation, not browser","case":"Yoyogi hands-off start penalty","startHour":7,"simulatedSeconds":20,"stepSeconds":0.004166666666666667,"score":-600,"speedMps":0,"distanceTravelledM":2.561536310717893,"emergencyBrakeLatched":true}
{"source":"core simulation, not browser","case":"Yoyogi hands-off start penalty","startHour":20,"simulatedSeconds":20,"stepSeconds":0.004166666666666667,"score":-600,"speedMps":0,"distanceTravelledM":2.5615232101717202,"emergencyBrakeLatched":true}
*/
