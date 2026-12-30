function normalizeNavigationUrl(value, baseUrl) {
  try {
    const url = new URL(value, baseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    url.hostname = url.hostname.toLowerCase().replace(/\.+$/, "");
    if ((url.protocol === "http:" && url.port === "80") ||
        (url.protocol === "https:" && url.port === "443")) url.port = "";
    return url.href;
  } catch (error) {
    return null;
  }
}

function isHashOnlyNavigation(currentUrl, targetUrl) {
  try {
    const normalizedCurrent = normalizeNavigationUrl(currentUrl);
    const normalizedTarget = normalizeNavigationUrl(targetUrl, currentUrl);
    if (!normalizedCurrent || !normalizedTarget) return false;
    const current = new URL(normalizedCurrent);
    const target = new URL(normalizedTarget);
    return current.origin === target.origin &&
      current.pathname === target.pathname &&
      current.search === target.search &&
      current.hash !== target.hash;
  } catch (error) {
    return false;
  }
}

function getPageContentSignature(document) {
  const text = String(document?.body?.innerText ?? document?.body?.textContent ?? "");
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return text.length + ":" + (hash >>> 0).toString(16);
}

function monitorHashContentChange(beforeSignature, tab, originatingDocument) {
  showToast("Checking hash-based pagination");
  let attempts = 0;
  const verify = () => {
    let browser = null;
    try {
      browser = tab?.linkedBrowser;
    } catch (error) {
      browser = null;
    }
    let currentDocument = null;
    try {
      currentDocument = browser?.contentDocument;
    } catch (error) {
      currentDocument = null;
    }
    if (!browser || !originatingDocument || currentDocument !== originatingDocument) {
      showToast("Hash verification unavailable");
      return;
    }
    let afterSignature;
    try {
      afterSignature = getPageContentSignature(originatingDocument);
    } catch (error) {
      showToast("Hash verification unavailable");
      return;
    }
    if (afterSignature !== beforeSignature) {
      showToast("Page content updated");
      return;
    }
    attempts++;
    if (attempts >= 8) {
      showToast("Fragment changed, but page content did not update");
      return;
    }
    window.setTimeout(verify, 400);
  };
  window.setTimeout(verify, 400);
}

function navigateHashTarget(tab, targetUrl, mode) {
  const browser = tab?.linkedBrowser;
  const contentWindow = browser?.contentWindow;
  if (!contentWindow?.location) return false;
  let target;
  try {
    target = new URL(targetUrl);
  } catch (error) {
    return false;
  }
  const originatingDocument = browser.contentDocument || contentWindow.document;
  const beforeSignature = getPageContentSignature(originatingDocument);
  try {
    contentWindow.location.hash = target.hash;
  } catch (error) {
    debugLog("hash-navigation-failed", { errorName: error?.name || "Error" });
    return false;
  }
  if (mode === "allow") {
    showToast("Fragment changed; page content may not have changed");
  } else {
    monitorHashContentChange(beforeSignature, tab, originatingDocument);
  }
  return true;
}

const pendingNavigations = new WeakMap();
const PENDING_NAVIGATION_WINDOW_MS = 10000;

function clearPendingNavigation(browser, pending) {
  if (pendingNavigations.get(browser) === pending) pendingNavigations.delete(browser);
  if (pending.listener) {
    try { browser.removeEventListener("pageshow", pending.listener, true); } catch (error) {}
  }
}

function beginPendingNavigation(browser, sourceUrl, targetUrl) {
  const pending = {
    source: normalizeNavigationUrl(sourceUrl),
    target: normalizeNavigationUrl(targetUrl),
    expiresAt: Date.now() + PENDING_NAVIGATION_WINDOW_MS,
    listener: null
  };
  pendingNavigations.set(browser, pending);
  if (typeof browser.addEventListener === "function") {
    pending.listener = () => {
      const current = normalizeNavigationUrl(browser.currentURI?.spec);
      if (current && current !== pending.source) clearPendingNavigation(browser, pending);
    };
    browser.addEventListener("pageshow", pending.listener, true);
  }
  window.setTimeout(() => clearPendingNavigation(browser, pending), PENDING_NAVIGATION_WINDOW_MS);
  return pending;
}

function isPendingNavigationCycle(browser, targetUrl) {
  const pending = pendingNavigations.get(browser);
  if (!pending) return false;
  if (pending.expiresAt <= Date.now()) {
    clearPendingNavigation(browser, pending);
    return false;
  }
  const target = normalizeNavigationUrl(targetUrl);
  const cycle = Boolean(target && (target === pending.target || target === pending.source));
  if (cycle) {
    debugLog("navigation-cycle-rejected", {
      reason: target === pending.target ? "repeated-pending-target" : "pending-navigation-backtrack"
    });
  }
  return cycle;
}

let lastNavigationWasHash = false;

function getNavigationCompatibility(tab) {
  const browser = tab?.linkedBrowser;
  const missing = [];
  if (!browser) missing.push("selected tab browser");
  if (typeof Services.scriptSecurityManager?.getSystemPrincipal !== "function") missing.push("system principal API");
  if (typeof browser?.loadURI !== "function" && typeof browser?.fixupAndLoadURIString !== "function") {
    missing.push("browser URI navigation API");
  }
  if (typeof browser?.loadURI === "function" &&
      typeof Services.io?.newURI !== "function" &&
      typeof browser?.fixupAndLoadURIString !== "function") {
    missing.push("URI construction API");
  }
  return { compatible: missing.length === 0, missing };
}

