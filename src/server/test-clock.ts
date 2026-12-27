/**
 * @file Test helper that moves the log limiter's clock
 */

/** Hours handed out so far; shared by every test file in the process. */
let hoursPassed = 0;

/** Puts the current test in a fresh log interval, so its first log line is written. */
export function startFreshLogInterval(): void {
  hoursPassed += 1;
  vi.spyOn(performance, "now").mockReturnValue(hoursPassed * 3_600_000);
}
