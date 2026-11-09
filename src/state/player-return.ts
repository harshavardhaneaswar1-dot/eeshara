/**
 * The one-way close hand-off between the full player and the mini player it
 * returns to.
 *
 * The player page stamps the instant any of its close paths begin (a
 * committed page-down drag, the handle button, the header chevron). A dock
 * bubble remounting as the route pops reads this moment and appears in its
 * dock without any arrival motion. Nothing else is shared: no carried
 * geometry, no choreography state — one timestamp, two plain functions.
 */

/** The instant the player last started closing (ms epoch). */
let lastReturnAt = 0;

/** Stamp this from every player close path, just before routing back. */
export function stampPlayerReturn(): void {
  lastReturnAt = Date.now();
}

/** Whether the player has returned to a bubble within the given window. */
export function playerReturnIsFresh(windowMs: number): boolean {
  return lastReturnAt !== 0 && Date.now() - lastReturnAt < windowMs;
}
