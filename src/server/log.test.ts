/**
 * @file Tests for log rate limiting
 */

import { createRateLimitedLog } from "./log.js";

/**
 * Sets the monotonic clock the limiter reads.
 * @param milliseconds - the time to report
 */
function setClock(milliseconds: number): void {
  vi.spyOn(performance, "now").mockReturnValue(milliseconds);
}

describe("createRateLimitedLog", () => {
  it("writes the first line straight away", () => {
    const write = vi.fn();
    setClock(5);
    createRateLimitedLog(write)("first");
    expect(write).toHaveBeenCalledExactlyOnceWith("first");
  });

  it("drops lines inside the interval", () => {
    const write = vi.fn();
    const log = createRateLimitedLog(write);
    setClock(0);
    log("first");
    setClock(59_999);
    log("second");
    expect(write).toHaveBeenCalledExactlyOnceWith("first");
  });

  it("writes again after the interval, with how many lines it dropped", () => {
    const write = vi.fn();
    const log = createRateLimitedLog(write);
    setClock(0);
    log("first");
    setClock(1_000);
    log("second");
    log("third");
    setClock(60_000);
    log("fourth");
    expect(write).toHaveBeenLastCalledWith("fourth (2 similar lines dropped)");
    setClock(120_000);
    log("fifth");
    expect(write).toHaveBeenLastCalledWith("fifth");
  });

  it("keeps separate limiters apart", () => {
    const write = vi.fn();
    setClock(0);
    createRateLimitedLog(write)("one");
    createRateLimitedLog(write)("two");
    expect(write).toHaveBeenCalledTimes(2);
  });
});
