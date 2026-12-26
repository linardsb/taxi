/**
 * VID delivery pacing (#327, part 2). Constants only: one value for the whole
 * platform, none a business knob, so not `platform_config` columns.
 */

/** How often the outbox is swept. A ride is reported within about this long of completing. */
export const VID_SWEEP_INTERVAL_MS = 30_000;

/** Rows sent per sweep; the rest wait one interval. */
export const VID_BATCH_LIMIT = 50;

/**
 * Backoff after a `retryable` answer: a row with `attempts = n` is due again
 * `min(base × 2^(n−1), max)` after its last attempt, so 30 s, 1 min, 2 min, …,
 * capped at 30 min from the 7th attempt on (`derived`: 30 s × 2^6 = 32 min > 30).
 */
export const VID_BACKOFF_BASE_MS = 30_000;
export const VID_BACKOFF_MAX_MS = 1_800_000;

/**
 * The oldest undelivered row's age that raises `ride.vid.queue_stalled`, and
 * the least time between two such alerts. MK 541 p. 11 says "nekavējoties"
 * with no figure; 15 min is an `expected` default. A long pause logs at most 4
 * alerts an hour, not one per sweep (`derived`: 3600 s / 900 s = 4).
 */
export const VID_STALL_ALERT_MS = 900_000;
