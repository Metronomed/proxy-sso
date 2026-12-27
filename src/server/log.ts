/**
 * @file Rate limiting for log lines that a request can trigger
 */

/** Minimum gap between two lines from one limiter. */
const LOG_INTERVAL_MS = 60_000;

/**
 * Wraps a log call so it writes at most one line per interval, with a count of the lines it dropped.
 * @param write - writes one line, e.g. `(line) => console.warn(line)`
 * @returns a log function with the same shape that drops lines inside the interval
 */
export function createRateLimitedLog(write: (line: string) => void): (line: string) => void {
  let lastLoggedAt: number | undefined;
  let droppedCount = 0;

  return (line) => {
    const now = performance.now();
    if (lastLoggedAt !== undefined && now - lastLoggedAt < LOG_INTERVAL_MS) {
      droppedCount += 1;
      return;
    }
    const droppedNote = droppedCount > 0 ? ` (${droppedCount} similar lines dropped)` : "";
    lastLoggedAt = now;
    droppedCount = 0;
    write(`${line}${droppedNote}`);
  };
}
