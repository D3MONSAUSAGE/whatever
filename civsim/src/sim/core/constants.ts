/** Real-time ticks per second at 1× speed. */
export const TICKS_PER_SECOND = 10;
/** Game seconds that elapse per tick. Never varies with speed. */
export const GAME_SECONDS_PER_TICK = 6;
export const TICKS_PER_HOUR = 3600 / GAME_SECONDS_PER_TICK; // 600
export const TICKS_PER_DAY = TICKS_PER_HOUR * 24; // 14 400
/** Walking speed in tiles per tick (≈2 tiles per real second at 1×). */
export const WALK_SPEED = 0.2;
export const START_HOUR = 7;
