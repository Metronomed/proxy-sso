// src/web/redirect.ts
const PROXY_RELOAD_AT_KEY = "proxy-sso:reload-at";
const PROXY_RELOAD_COOLDOWN_MS = 60000;
const PROXY_AWARE_FETCH_INIT = { redirect: "manual" };
function isProxyRedirect(res) {
  return res.type === "opaqueredirect" || res.redirected;
}
async function clearServiceWorkerAndReload() {
  await Promise.allSettled([unregisterServiceWorkers(), clearCaches()]);
  window.location.reload();
  return new Promise(() => {});
}
async function unregisterServiceWorkers() {
  if (!("serviceWorker" in navigator))
    return;
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((registration) => registration.unregister()));
}
async function clearCaches() {
  if (!("caches" in window))
    return;
  const keys = await caches.keys();
  await Promise.all(keys.map((key) => caches.delete(key)));
}
function claimReload() {
  try {
    const lastReloadAt = Number(sessionStorage.getItem(PROXY_RELOAD_AT_KEY) ?? 0);
    const elapsed = Date.now() - lastReloadAt;
    if (elapsed >= 0 && elapsed < PROXY_RELOAD_COOLDOWN_MS)
      return false;
    sessionStorage.setItem(PROXY_RELOAD_AT_KEY, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}
async function recoverFromProxyRedirect(options = {}) {
  if (!claimReload()) {
    throw options.createGiveUpError?.() ?? new Error("Sign-in required - reload the page");
  }
  return clearServiceWorkerAndReload();
}
// src/web/service-worker.ts
const PROXY_NAVIGATE_FALLBACK_DENYLIST = [
  /^\/cdn-cgi(?:[/?]|$)/i,
  /^\/\.pomerium(?:[/?]|$)/i
];
export {
  PROXY_AWARE_FETCH_INIT,
  PROXY_NAVIGATE_FALLBACK_DENYLIST,
  clearServiceWorkerAndReload,
  isProxyRedirect,
  recoverFromProxyRedirect
};

//# debugId=DB481D64A5DB648D64756E2164756E21
//# sourceMappingURL=index.js.map
