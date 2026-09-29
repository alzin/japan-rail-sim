import type { Game } from '../core/game';

/** Cab and HUD must retain the missed platform while recovery is pending. */
export function serviceTarget(game: Game) {
  const recovering = game.missedStop && game.atStation && game.stoppedAtIndex >= 0;
  const station = recovering ? game.outer.stations[game.stoppedAtIndex] : game.nextStation;
  const raw = recovering
    ? game.outer.distanceForward(game.train.s, game.stopMark(game.stoppedAtIndex))
    : game.signedDistToNextStop();
  return { station, distanceM: raw > game.outer.length / 2 ? raw - game.outer.length : raw };
}
