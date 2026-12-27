/**
 * @file Tests for redirect detection and reload recovery
 * @vitest-environment jsdom
 */

import {
  clearServiceWorkerAndReload,
  isProxyRedirect,
  PROXY_AWARE_FETCH_INIT,
  recoverFromProxyRedirect,
} from "./redirect.js";
import { PROXY_NAVIGATE_FALLBACK_DENYLIST } from "./service-worker.js";

/** Fields of a Response that redirect detection reads. */
interface IResponseFields {
  /** Response type - "opaqueredirect" for unfollowed redirects. */
  type?: ResponseType;
  /** Whether fetch followed a redirect. */
  redirected?: boolean;
}

/**
 * Builds a minimal Response stand-in.
 * @param fields - type and redirected flag
 * @returns an object shaped like a Response for these checks
 */
function fakeResponse(fields: IResponseFields): Response {
  return { type: fields.type ?? "basic", redirected: fields.redirected ?? false } as Response;
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isProxyRedirect", () => {
  it("detects an unfollowed (manual) redirect", () => {
    expect(isProxyRedirect(fakeResponse({ type: "opaqueredirect" }))).toBe(true);
  });

  it("detects a followed redirect", () => {
    expect(isProxyRedirect(fakeResponse({ redirected: true }))).toBe(true);
  });

  it("ignores a normal response", () => {
    expect(isProxyRedirect(fakeResponse({}))).toBe(false);
  });
});

describe("recoverFromProxyRedirect", () => {
  it("reloads the page", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    void recoverFromProxyRedirect();
    await vi.waitFor(() => expect(reloadMock).toHaveBeenCalledOnce());
  });

  it("gives up with the app's error instead of reloading again within the cooldown", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    void recoverFromProxyRedirect();
    await vi.waitFor(() => expect(reloadMock).toHaveBeenCalledOnce());

    const giveUpError = new Error("app error");
    await expect(recoverFromProxyRedirect({ createGiveUpError: () => giveUpError })).rejects.toBe(
      giveUpError,
    );
    expect(reloadMock).toHaveBeenCalledOnce();
  });

  it("falls back to a generic error when the app supplies none", async () => {
    vi.stubGlobal("location", { reload: vi.fn() });
    void recoverFromProxyRedirect();
    await expect(recoverFromProxyRedirect()).rejects.toThrow("Sign-in required");
  });

  it("still reloads when the browser refuses service worker and cache access", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    const refuse = () =>
      Promise.reject(new DOMException("The operation is insecure", "SecurityError"));
    vi.stubGlobal("navigator", { serviceWorker: { getRegistrations: refuse } });
    vi.stubGlobal("caches", { keys: refuse });

    void recoverFromProxyRedirect();
    await vi.waitFor(() => expect(reloadMock).toHaveBeenCalledOnce());
  });

  it("gives up with the app's error when sessionStorage is unavailable", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Access is denied", "SecurityError");
    });

    const giveUpError = new Error("app error");
    await expect(recoverFromProxyRedirect({ createGiveUpError: () => giveUpError })).rejects.toBe(
      giveUpError,
    );
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("gives up when the reload can't be recorded", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });

    await expect(recoverFromProxyRedirect()).rejects.toThrow("Sign-in required");
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("treats a reload timestamp in the future as stale", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    sessionStorage.setItem("proxy-sso:reload-at", String(Date.now() + 3_600_000));

    void recoverFromProxyRedirect();
    await vi.waitFor(() => expect(reloadMock).toHaveBeenCalledOnce());
  });
});

describe("the reload cooldown", () => {
  const RELOAD_AT_KEY = "proxy-sso:reload-at";

  it("records when it reloaded", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    const before = Date.now();

    void recoverFromProxyRedirect();
    await vi.waitFor(() => expect(reloadMock).toHaveBeenCalledOnce());
    expect(Number(sessionStorage.getItem(RELOAD_AT_KEY))).toBeGreaterThanOrEqual(before);
  });

  it("gives up while the last reload is under a minute old", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now() - 59_000));

    await expect(recoverFromProxyRedirect()).rejects.toThrow("Sign-in required");
    expect(reloadMock).not.toHaveBeenCalled();
  });

  it("reloads again once the last reload is over a minute old", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    sessionStorage.setItem(RELOAD_AT_KEY, String(Date.now() - 61_000));

    void recoverFromProxyRedirect();
    await vi.waitFor(() => expect(reloadMock).toHaveBeenCalledOnce());
  });

  it("reloads when the stored time is not a number", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    sessionStorage.setItem(RELOAD_AT_KEY, "not-a-number");

    void recoverFromProxyRedirect();
    await vi.waitFor(() => expect(reloadMock).toHaveBeenCalledOnce());
    expect(Number(sessionStorage.getItem(RELOAD_AT_KEY))).toBeGreaterThan(0);
  });
});

describe("clearServiceWorkerAndReload", () => {
  it("unregisters every service worker and deletes every cache before reloading", async () => {
    const steps: string[] = [];
    const registration = (name: string) => ({
      unregister: async () => {
        await Promise.resolve();
        steps.push(`unregister ${name}`);
        return true;
      },
    });
    vi.stubGlobal("navigator", {
      serviceWorker: {
        getRegistrations: () => Promise.resolve([registration("a"), registration("b")]),
      },
    });
    vi.stubGlobal("caches", {
      keys: () => Promise.resolve(["shell", "data"]),
      delete: async (key: string) => {
        await Promise.resolve();
        steps.push(`delete ${key}`);
        return true;
      },
    });
    vi.stubGlobal("location", { reload: () => steps.push("reload") });

    void clearServiceWorkerAndReload();
    await vi.waitFor(() => expect(steps).toContain("reload"));
    expect(steps.at(-1)).toBe("reload");
    expect(steps.toSorted()).toEqual([
      "delete data",
      "delete shell",
      "reload",
      "unregister a",
      "unregister b",
    ]);
  });

  it("reloads without a cooldown, leaving loop protection to the caller", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });

    void clearServiceWorkerAndReload();
    void clearServiceWorkerAndReload();
    await vi.waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(2));
  });

  it("reloads in a browser with no service worker or cache support", async () => {
    const reloadMock = vi.fn();
    vi.stubGlobal("location", { reload: reloadMock });
    vi.stubGlobal("navigator", {});

    void clearServiceWorkerAndReload();
    await vi.waitFor(() => expect(reloadMock).toHaveBeenCalledOnce());
  });
});

describe("PROXY_AWARE_FETCH_INIT", () => {
  it("stops fetch from following a redirect", () => {
    expect(PROXY_AWARE_FETCH_INIT).toEqual({ redirect: "manual" });
  });
});

describe("PROXY_NAVIGATE_FALLBACK_DENYLIST", () => {
  it("covers Cloudflare Access and Pomerium paths but not app routes", () => {
    const denied = (path: string) => PROXY_NAVIGATE_FALLBACK_DENYLIST.some((re) => re.test(path));
    expect(denied("/cdn-cgi/access/logout")).toBe(true);
    expect(denied("/.pomerium/sign_out")).toBe(true);
    expect(denied("/recipes")).toBe(false);
  });

  it.each(["/cdn-cgi", "/CDN-CGI/access/logout", "/cdn-cgi?x=1", "/.pomerium", "/.Pomerium/"])(
    "covers %s",
    (path) => {
      expect(PROXY_NAVIGATE_FALLBACK_DENYLIST.some((re) => re.test(path))).toBe(true);
    },
  );

  it.each(["/cdn-cgi-x", "/x/cdn-cgi/", "/.pomeriumx", "/recipes/.pomerium/"])(
    "leaves %s to the app",
    (path) => {
      expect(PROXY_NAVIGATE_FALLBACK_DENYLIST.some((re) => re.test(path))).toBe(false);
    },
  );
});
