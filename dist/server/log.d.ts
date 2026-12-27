/**
 * @file Rate limiting for log lines that a request can trigger
 */
/**
 * Wraps a log call so it writes at most one line per interval, with a count of the lines it dropped.
 * @param write - writes one line, e.g. `(line) => console.warn(line)`
 * @returns a log function with the same shape that drops lines inside the interval
 */
export declare function createRateLimitedLog(write: (line: string) => void): (line: string) => void;
