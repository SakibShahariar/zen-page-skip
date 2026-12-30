"use strict";

const MOD_VERSION = "0.27.7";
const PREF_BRANCH = "zen-page-skip.";
const DEFAULT_NEXT_SHORTCUT = "Alt+]";
const DEFAULT_PREVIOUS_SHORTCUT = "Alt+[";
const DEFAULT_JUMP_SHORTCUT = "Alt+Shift+P";
const DEFAULT_TOGGLE_SITE_SHORTCUT = "Alt+Shift+D";
const DEFAULT_TOGGLE_TAB_SHORTCUT = "Alt+Shift+X";

const NEXT_TEXT = ["next", "next page", "go to next page", "older", "older posts", "siguiente", "siguiente página", "suivant", "prochain", "weiter", "nächste", "próximo", "próxima", "下一页", "下页", "次へ", "次のページ", "다음", "다음 페이지", "التالي", "الصفحة التالية", "следующая", "следующий", "следующая страница", "następna", "następna strona", "volgende", "pagina successiva", "prossimo"];
const PREVIOUS_TEXT = ["previous", "prev", "previous page", "go to previous page", "newer", "newer posts", "anterior", "página anterior", "précédent", "précédente", "zurück", "vorherige", "上一页", "前一页", "前へ", "前のページ", "이전", "이전 페이지", "السابق", "الصفحة السابقة", "предыдущая", "предыдущий", "предыдущая страница", "poprzednia", "poprzednia strona", "vorige", "pagina precedente", "precedente"];
const NEXT_SYMBOLS = [">", "»", "›", "→"];
const PREVIOUS_SYMBOLS = ["<", "«", "‹", "←"];

const PAGE_PATTERNS = [
  { regex: /([?&])page=(\d+)/i, build: (url, page) => url.replace(/([?&])page=\d+/i, `$1page=${page}`) },
  { regex: /([?&])p=(\d+)/i, build: (url, page) => url.replace(/([?&])p=\d+/i, `$1p=${page}`) },
  { regex: /\/page\/(\d+)/i, build: (url, page) => url.replace(/\/page\/\d+/i, `/page/${page}`) },
  { regex: /\/page-(\d+)/i, build: (url, page) => url.replace(/\/page-\d+(?=[/?#]|$)/i, `/page-${page}`) },
  { regex: /\/pg-(\d+)/i, build: (url, page) => url.replace(/\/pg-\d+(?=[/?#]|$)/i, `/pg-${page}`) },
  { regex: /(#page=)(\d+)/i, build: (url, page) => url.replace(/#page=\d+/i, `#page=${page}`) }
];

function getPageNumberFromUrl(url) {
  for (const pattern of PAGE_PATTERNS) {
    const match = url.match(pattern.regex);
    if (!match) continue;
    const page = Number.parseInt(match[match.length - 1], 10);
    if (Number.isSafeInteger(page) && page >= 1) return page;
  }
  const customPage = getCustomPageTemplate(url)?.page;
  return Number.isSafeInteger(customPage) && customPage >= 1 ? customPage : null;
}

function validateNumberedFallback(currentUrl, targetUrl, document) {
  if (!document || typeof document.querySelectorAll !== "function") {
    return { valid: true, reason: "document-unavailable", observedPages: [] };
  }
  const currentPage = getPageNumberFromUrl(currentUrl);
  const targetPage = getPageNumberFromUrl(targetUrl);
  if (currentPage === null || targetPage === null) {
    return { valid: true, reason: "page-number-unavailable", observedPages: [] };
  }

  const observedPages = new Set();
  try {
    const origin = new URL(currentUrl).origin;
    for (const anchor of document.querySelectorAll("a[href]")) {
      const href = anchor.href || anchor.getAttribute("href");
      if (!href) continue;
      const candidate = new URL(href, currentUrl);
      if (candidate.origin !== origin || candidate.username || candidate.password) continue;
      const page = getPageNumberFromUrl(candidate.href);
      if (page !== null) observedPages.add(page);
    }
  } catch (error) {
    debugLog("numbered-fallback-validation-unavailable", {});
    return { valid: true, reason: "validation-error", observedPages: [] };
  }

  if (observedPages.size === 0) {
    return { valid: true, reason: "no-observed-page-links", observedPages: [] };
  }
  return {
    valid: observedPages.has(targetPage),
    reason: observedPages.has(targetPage) ? "target-observed" : "target-not-observed",
    observedPages: Array.from(observedPages).sort((a, b) => a - b)
  };
}

function getNumberedPageUrl(url, direction) {
  for (const pattern of PAGE_PATTERNS) {
    const match = url.match(pattern.regex);
    if (!match) continue;
    const currentPage = Number.parseInt(match[match.length - 1], 10);
    if (!Number.isSafeInteger(currentPage) || currentPage < 1) continue;
    const nextPage = currentPage + direction;
    if (!Number.isSafeInteger(nextPage) || nextPage < 1 || nextPage > 1000000) return null;
    const candidate = pattern.build(url, nextPage);
    return candidate !== url ? candidate : null;
  }
  return getCustomNumberedPageUrl(url, direction);
}

function escapeRegExp(value) {
  const special = new Set(["\\", ".", "+", "*", "?", "^", "$", "{", "}", "(", ")", "|", "[", "]"]);
  return Array.from(value).map((character) => special.has(character) ? "\\" + character : character).join("");
}

function getCustomPageTemplate(url) {
  const template = getSiteRule(url)?.pageTemplate;
  if (!template) return null;
  if (template.split("{page}").length !== 2) {
    debugLog("custom-page-template-invalid", { reason: "placeholder-count" });
    return null;
  }
  try {
    const current = new URL(url);
    const marker = "ZENPAGESKIPMARKER";
    const templateUrl = new URL(template.replace("{page}", marker), current.href);
    if (templateUrl.username || templateUrl.password) {
      debugLog("custom-page-template-invalid", { reason: "credentials" });
      return null;
    }
    if (templateUrl.origin !== current.origin) {
      debugLog("custom-page-template-invalid", { reason: "cross-origin" });
      return null;
    }
    const parts = templateUrl.href.split(marker);
    if (parts.length !== 2) {
      debugLog("custom-page-template-invalid", { reason: "placeholder-count" });
      return null;
    }
    const expression = new RegExp("^" + escapeRegExp(parts[0]) + "(\\d+)" + escapeRegExp(parts[1]) + "$");
    const match = current.href.match(expression);
    if (!match) return null;
    const page = Number(match[1]);
    if (!Number.isSafeInteger(page) || page < 1) return null;
    return { template, page, current };
  } catch (error) {
    debugLog("custom-page-template-invalid", { reason: "invalid-url" });
    return null;
  }
}

function getCustomPageUrl(url, page) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) return null;
  const info = getCustomPageTemplate(url);
  if (!info) return null;
  try {
    const target = new URL(info.template.replace("{page}", String(page)), info.current.href);
    return target.origin === info.current.origin && !target.username && !target.password ? target.href : null;
  } catch (error) {
    return null;
  }
}

function getCustomNumberedPageUrl(url, direction) {
  const info = getCustomPageTemplate(url);
  if (!info) return null;
  return getCustomPageUrl(url, info.page + direction);
}

function getSpecificPageUrl(url, page) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) return null;
  for (const pattern of PAGE_PATTERNS) {
    if (url.match(pattern.regex)) return pattern.build(url, page);
  }
  return getCustomPageUrl(url, page);
}

// First pages often carry no page segment at all (for example a WordPress
// home page or a sextb genre listing), so jump-to-page can build the target
// from a same-origin numbered page link already present in the document.
function getObservedPageUrl(currentUrl, page, document) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) return null;
  if (!document || typeof document.querySelectorAll !== "function") return null;
  let origin;
  try {
    origin = new URL(currentUrl).origin;
  } catch (error) {
    return null;
  }
  const normalizedCurrent = normalizeNavigationUrl(currentUrl);
  try {
    for (const anchor of document.querySelectorAll("a[href]")) {
      const href = anchor.href || anchor.getAttribute?.("href");
      if (!href) continue;
      let candidate;
      try {
        candidate = new URL(href, currentUrl);
      } catch (error) {
        continue;
      }
      if (candidate.origin !== origin || candidate.username || candidate.password) continue;
      if (getPageNumberFromUrl(candidate.href) === null) continue;
      const target = getSpecificPageUrl(candidate.href, page);
      const normalized = target ? normalizeNavigationUrl(target) : null;
      if (normalized && normalized !== normalizedCurrent) return normalized;
    }
  } catch (error) {
    return null;
  }
  return null;
}

let lastShortcutAt = 0;

const TOAST_ID = "zen-page-skip-toast";
const TOAST_DURATION_MS = 1800;

function getShortcut(name, fallback) {
  try {
    const key = PREF_BRANCH + name;
    const value = Services.prefs.getStringPref(key, "");
    if (value.trim()) return value.trim();
    if (name.endsWith("-shortcut") && Services.prefs.prefHasUserValue?.(key)) return "";
    return fallback;
  } catch (error) {
    console.warn(`[Zen Page Skip] Could not read preference ${name}:`, error);
    return fallback;
  }
}

let cachedShortcuts = null;
let shortcutObserversRegistered = false;

function getShortcuts() {
  if (shortcutObserversRegistered && cachedShortcuts) return cachedShortcuts;
  const shortcuts = {
    next: getShortcut("next-shortcut", DEFAULT_NEXT_SHORTCUT),
    previous: getShortcut("previous-shortcut", DEFAULT_PREVIOUS_SHORTCUT),
    jump: getShortcut("jump-to-page-shortcut", DEFAULT_JUMP_SHORTCUT),
    toggleSite: getShortcut("toggle-site-shortcut", DEFAULT_TOGGLE_SITE_SHORTCUT),
    toggleTab: getShortcut("toggle-tab-shortcut", DEFAULT_TOGGLE_TAB_SHORTCUT)
  };
  if (shortcutObserversRegistered) cachedShortcuts = shortcuts;
  return shortcuts;
}

function observeShortcutPreferences() {
  if (typeof Services.prefs.addObserver !== "function") return;
  const names = ["next-shortcut", "previous-shortcut", "jump-to-page-shortcut", "toggle-site-shortcut", "toggle-tab-shortcut"].map((name) => PREF_BRANCH + name);
  const observer = {
    observe(_subject, topic, data) {
      if (topic === "nsPref:changed" && names.includes(data)) {
        cachedShortcuts = null;
        reportShortcutWarnings();
      }
    }
  };
  const registered = [];
  try {
    for (const name of names) {
      Services.prefs.addObserver(name, observer);
      registered.push(name);
    }
    shortcutObserversRegistered = true;
    window.addEventListener("unload", () => {
      for (const name of registered) Services.prefs.removeObserver(name, observer);
      shortcutObserversRegistered = false;
      cachedShortcuts = null;
    }, { once: true });
  } catch (error) {
    for (const name of registered) {
      try { Services.prefs.removeObserver(name, observer); } catch (removeError) {}
    }
    shortcutObserversRegistered = false;
    cachedShortcuts = null;
  }
}

function getDisabledSites() {
  try {
    return Services.prefs.getStringPref(PREF_BRANCH + "disabled-sites", "")
      .split(/[\n,]/)
      .map((site) => site.trim().toLowerCase())
      .filter(Boolean);
  } catch (error) {
    return [];
  }
}

function getCooldownMs() {
  const value = Number(getShortcut("cooldown-ms", "400"));
  if (!Number.isFinite(value)) return 400;
  return Math.min(Math.max(Math.round(value), 0), 5000);
}

function isCooldownActive() {
  const now = Date.now();
  if (now - lastShortcutAt < getCooldownMs()) return true;
  lastShortcutAt = now;
  return false;
}

function getToastEnabled() {
  try {
    return Services.prefs.getBoolPref(PREF_BRANCH + "toast-enabled", true);
  } catch (error) {
    return true;
  }
}

function getToastDuration() {
  try {
    const value = Services.prefs.getIntPref(PREF_BRANCH + "toast-duration-ms", TOAST_DURATION_MS);
    return Math.min(Math.max(value, 500), 10000);
  } catch (error) {
    return TOAST_DURATION_MS;
  }
}

const SETTINGS_SCHEMA = {
  "next-shortcut": { type: "string", defaultValue: "Alt+]" },
  "previous-shortcut": { type: "string", defaultValue: "Alt+[" },
  "jump-to-page-shortcut": { type: "string", defaultValue: "Alt+Shift+P" },
  "toggle-site-shortcut": { type: "string", defaultValue: "Alt+Shift+D" },
  "toggle-tab-shortcut": { type: "string", defaultValue: "Alt+Shift+X" },
  "disabled-sites": { type: "string", defaultValue: "" },
  "cooldown-ms": { type: "string", defaultValue: "400" },
  "toast-enabled": { type: "boolean", defaultValue: true },
  "toast-duration-ms": { type: "integer", defaultValue: 1800 },
  "confidence-threshold": { type: "integer", defaultValue: 70 },
  "excluded-selectors": { type: "string", defaultValue: "" },
  "debug-mode": { type: "boolean", defaultValue: false },
  "preview-before-navigation": { type: "boolean", defaultValue: false },
  "next-words": { type: "string", defaultValue: "" },
  "previous-words": { type: "string", defaultValue: "" },
  "site-rules": { type: "string", defaultValue: "" }
};

function readSetting(name, schema) {
  const key = PREF_BRANCH + name;
  if (schema.type === "boolean") return Services.prefs.getBoolPref(key, schema.defaultValue);
  if (schema.type === "integer") return Services.prefs.getIntPref(key, schema.defaultValue);
  return Services.prefs.getStringPref(key, schema.defaultValue);
}

function exportSettings() {
  const settings = {};
  for (const [name, schema] of Object.entries(SETTINGS_SCHEMA)) {
    try {
      settings[name] = readSetting(name, schema);
    } catch (error) {
      settings[name] = schema.defaultValue;
    }
  }
  return JSON.stringify({ schemaVersion: 1, settings }, null, 2);
}

// JSON.parse silently collapses duplicate object keys (last value wins),
// which can hide a second, conflicting settings or site-rule entry in an
// import payload. Detect duplicates per object (with string escapes
// decoded, so "\u0061" and "a" collide) before the payload is parsed.
function hasDuplicateJsonKeys(input) {
  if (typeof input !== "string") return false;
  let index = 0;
  const length = input.length;
  const duplicateError = { duplicateJson: true };
  const fail = () => { throw new Error("invalid-json"); };
  const skipWhitespace = () => {
    while (index < length && " \t\n\r".includes(input[index])) index++;
  };
  function parseString() {
    index++;
    let result = "";
    while (index < length) {
      const character = input[index++];
      if (character === '"') return result;
      if (character === "\\") {
        if (index >= length) fail();
        const escape = input[index++];
        if (escape === "u") {
          const hex = input.slice(index, index + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail();
          result += String.fromCharCode(Number.parseInt(hex, 16));
          index += 4;
        } else {
          const escapes = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };
          if (!(escape in escapes)) fail();
          result += escapes[escape];
        }
      } else {
        result += character;
      }
    }
    fail();
  }
  function parseValue(depth) {
    if (depth > 100) throw duplicateError;
    skipWhitespace();
    const character = input[index];
    if (character === '"') {
      parseString();
      return;
    }
    if (character === "{") {
      index++;
      const keys = new Set();
      skipWhitespace();
      if (input[index] === "}") { index++; return; }
      for (;;) {
        skipWhitespace();
        if (input[index] !== '"') fail();
        const key = parseString();
        if (keys.has(key)) throw duplicateError;
        keys.add(key);
        skipWhitespace();
        if (input[index++] !== ":") fail();
        parseValue(depth + 1);
        skipWhitespace();
        if (input[index] === ",") { index++; continue; }
        if (input[index] === "}") { index++; return; }
        fail();
      }
    }
    if (character === "[") {
      index++;
      skipWhitespace();
      if (input[index] === "]") { index++; return; }
      for (;;) {
        parseValue(depth + 1);
        skipWhitespace();
        if (input[index] === ",") { index++; continue; }
        if (input[index] === "]") { index++; return; }
        fail();
      }
    }
    const start = index;
    while (index < length && !" \t\n\r,}]".includes(input[index])) index++;
    if (index === start) fail();
  }
  try {
    parseValue(0);
    return false;
  } catch (error) {
    return error === duplicateError;
  }
}

function validateImportedSiteRules(value) {
  if (hasDuplicateJsonKeys(value)) return false;
  let rules;
  try {
    rules = JSON.parse(value);
  } catch (error) {
    return false;
  }
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) return false;
  const entries = Object.entries(rules);
  if (entries.length > 100) return false;

  const allowedKeys = new Set([
    "nextSelector", "previousSelector", "nextWords", "previousWords",
    "confidenceThreshold", "infiniteScroll", "pageTemplate", "enabled",
    "action", "hashMode"
  ]);
  const validHost = /^(?:\*\.)?[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i;

  const seenCanonicalHosts = new Set();
  for (const [pattern, rule] of entries) {
    const hostnamePattern = pattern.startsWith("*.") ? pattern.slice(2) : pattern;
    const labels = hostnamePattern.split(".");
    const validHostname = hostnamePattern.length <= 253 &&
      labels.every((label) => label.length <= 63 &&
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
    if (!validHost.test(pattern) || !validHostname ||
        !rule || typeof rule !== "object" || Array.isArray(rule)) return false;
    const canonicalHost = (pattern.startsWith("*.") ? "*." : "") + canonicalizeHostname(hostnamePattern);
    if (seenCanonicalHosts.has(canonicalHost)) return false;
    seenCanonicalHosts.add(canonicalHost);
    for (const key of Object.keys(rule)) {
      if (!allowedKeys.has(key)) return false;
    }

    for (const key of ["nextSelector", "previousSelector"]) {
      if (rule[key] === undefined) continue;
      if (typeof rule[key] !== "string" || rule[key].length > 512) return false;
      if (!rule[key].trim()) continue;
      try {
        if (typeof document?.createElement !== "function") return false;
        document.createElement("div").matches(rule[key]);
      } catch (error) {
        return false;
      }
    }

    for (const key of ["nextWords", "previousWords"]) {
      if (rule[key] === undefined) continue;
      if (!Array.isArray(rule[key]) || rule[key].length > 50 ||
          rule[key].some((word) => typeof word !== "string" || !word.trim() || word.length > 80)) return false;
    }

    if (rule.confidenceThreshold !== undefined &&
        (!Number.isInteger(rule.confidenceThreshold) || rule.confidenceThreshold < 50 || rule.confidenceThreshold > 150)) return false;
    if (rule.infiniteScroll !== undefined && !["allow", "block"].includes(rule.infiniteScroll)) return false;
    if (rule.enabled !== undefined && typeof rule.enabled !== "boolean") return false;
    if (rule.action !== undefined && !["auto", "click", "url"].includes(rule.action)) return false;
    if (rule.hashMode !== undefined && !["verify", "allow", "disable"].includes(rule.hashMode)) return false;

    if (rule.pageTemplate !== undefined) {
      if (typeof rule.pageTemplate !== "string" || rule.pageTemplate.length > 512) return false;
      if (rule.pageTemplate) {
        if (rule.pageTemplate.split("{page}").length !== 2) return false;
        const host = pattern.startsWith("*.") ? "zenpageskip." + pattern.slice(2) : pattern;
        try {
          const base = new URL("https://" + host + "/");
          const target = new URL(rule.pageTemplate.replace("{page}", "2"), base.href);
          if (!["http:", "https:"].includes(target.protocol) || target.origin !== base.origin ||
              target.username || target.password) return false;
        } catch (error) {
          return false;
        }
      }
    }
  }
  return true;
}

function validateImportedSetting(name, value, schema) {
  if (schema.type === "boolean") return typeof value === "boolean" ? { valid: true, value } : { valid: false };
  if (schema.type === "integer") {
    if (!Number.isInteger(value)) return { valid: false };
    if (name === "toast-duration-ms") return { valid: true, value: Math.min(Math.max(value, 500), 10000) };
    if (name === "confidence-threshold") return { valid: true, value: Math.min(Math.max(value, 50), 150) };
    return { valid: false };
  }
  if (typeof value !== "string" || value.length > 8192) return { valid: false };
  if (name === "cooldown-ms") {
    if (!value || Array.from(value).some((character) => character < "0" || character > "9")) return { valid: false };
    const numeric = Number(value);
    if (!Number.isSafeInteger(numeric)) return { valid: false };
    return { valid: true, value: String(Math.min(numeric, 5000)) };
  }
  if (name.endsWith("-shortcut") && value.trim() && !parseShortcut(value)) return { valid: false };
  if (name.endsWith("-shortcut") && !value.trim()) return { valid: true, value: "" };
  if (name === "site-rules" && value && !validateImportedSiteRules(value)) {
    return { valid: false };
  }
  return { valid: true, value };
}

function previewSettings(input) {
  if (typeof input !== "string" || input.length > 65536) {
    return { success: false, added: [], changed: [], unchanged: [], ignored: [], rejected: ["input"] };
  }
  let payload;
  try {
    payload = JSON.parse(input);
  } catch (error) {
    return { success: false, added: [], changed: [], unchanged: [], ignored: [], rejected: ["invalid JSON"] };
  }
  if (hasDuplicateJsonKeys(input)) {
    return { success: false, added: [], changed: [], unchanged: [], ignored: [], rejected: ["duplicate-keys"] };
  }
  if (!payload || payload.schemaVersion !== 1 || !payload.settings ||
      typeof payload.settings !== "object" || Array.isArray(payload.settings)) {
    return { success: false, added: [], changed: [], unchanged: [], ignored: [], rejected: ["unsupported schema"] };
  }

  const staged = [];
  const rejected = [];
  const ignored = [];
  for (const [name, value] of Object.entries(payload.settings)) {
    const schema = SETTINGS_SCHEMA[name];
    if (!schema) {
      ignored.push(name);
      continue;
    }
    const validated = validateImportedSetting(name, value, schema);
    if (!validated.valid) rejected.push(name);
    else staged.push({ name, schema, value: validated.value });
  }
  if (rejected.length) return { success: false, added: [], changed: [], unchanged: [], ignored, rejected };

  const added = [];
  const changed = [];
  const unchanged = [];
  let currentRules = {};
  let incomingRules = {};
  try {
    for (const item of staged) {
      const key = PREF_BRANCH + item.name;
      const hadUserValue = typeof Services.prefs.prefHasUserValue === "function"
        ? Services.prefs.prefHasUserValue(key)
        : true;
      const currentValue = readSetting(item.name, item.schema);
      if (!hadUserValue) added.push(item.name);
      else if (currentValue === item.value) unchanged.push(item.name);
      else changed.push(item.name);

      if (item.name === "site-rules") {
        try { currentRules = currentValue ? JSON.parse(currentValue) : {}; } catch (error) { currentRules = {}; }
        try { incomingRules = item.value ? JSON.parse(item.value) : {}; } catch (error) { incomingRules = {}; }
      }
    }
  } catch (error) {
    return { success: false, added: [], changed: [], unchanged: [], ignored, rejected: ["preferences-unavailable"] };
  }

  const newRules = [];
  const changedRules = [];
  const unchangedRules = [];
  const removedRules = [];
  for (const [host, rule] of Object.entries(incomingRules)) {
    if (!Object.prototype.hasOwnProperty.call(currentRules, host)) newRules.push(host);
    else if (JSON.stringify(currentRules[host]) === JSON.stringify(rule)) unchangedRules.push(host);
    else changedRules.push(host);
  }
  for (const host of Object.keys(currentRules)) {
    if (!Object.prototype.hasOwnProperty.call(incomingRules, host)) removedRules.push(host);
  }

  return {
    success: true, added, changed, unchanged, ignored, rejected: [],
    siteRules: { added: newRules, changed: changedRules, unchanged: unchangedRules, removed: removedRules }
  };
}

function importSettings(input) {
  const preview = previewSettings(input);
  if (!preview.success) {
    return { success: false, imported: [], rejected: preview.rejected, ignored: preview.ignored };
  }
  if (typeof Services.prompt?.confirm !== "function") {
    return { success: false, imported: [], rejected: ["confirmation-unavailable"], ignored: preview.ignored };
  }
  const summary = [
    "Review the settings import before applying it:",
    "New preferences: " + (preview.added.join(", ") || "none"),
    "Changed preferences: " + (preview.changed.join(", ") || "none"),
    "Unchanged preferences: " + (preview.unchanged.join(", ") || "none"),
    "New site rules: " + (preview.siteRules?.added.join(", ") || "none"),
    "Changed site rules: " + (preview.siteRules?.changed.join(", ") || "none"),
    "Removed site rules: " + (preview.siteRules?.removed.join(", ") || "none"),
    "Ignored unknown settings: " + (preview.ignored.join(", ") || "none")
  ].join("\n");
  let confirmed = false;
  try {
    confirmed = Services.prompt.confirm(window, "Zen Page Skip", summary);
  } catch (error) {
    debugLog("settings-import-confirmation-failed", { errorName: error?.name || "Error" });
    return { success: false, imported: [], rejected: ["confirmation-unavailable"], ignored: preview.ignored };
  }
  if (!confirmed) return { success: false, imported: [], rejected: ["cancelled"], ignored: preview.ignored };

  if (typeof input !== "string" || input.length > 65536) {
    return { success: false, imported: [], rejected: ["input"], ignored: [] };
  }
  let payload;
  try {
    payload = JSON.parse(input);
  } catch (error) {
    return { success: false, imported: [], rejected: ["invalid JSON"], ignored: [] };
  }
  if (!payload || payload.schemaVersion !== 1 || !payload.settings ||
      typeof payload.settings !== "object" || Array.isArray(payload.settings)) {
    return { success: false, imported: [], rejected: ["unsupported schema"], ignored: [] };
  }

  const staged = [];
  const rejected = [];
  const ignored = [];
  for (const [name, value] of Object.entries(payload.settings)) {
    const schema = SETTINGS_SCHEMA[name];
    if (!schema) {
      ignored.push(name);
      continue;
    }
    const validated = validateImportedSetting(name, value, schema);
    if (!validated.valid) rejected.push(name);
    else staged.push({ name, schema, value: validated.value });
  }
  if (rejected.length) return { success: false, imported: [], rejected, ignored };

  const snapshots = [];
  try {
    for (const item of staged) {
      const key = PREF_BRANCH + item.name;
      snapshots.push({
        item,
        hadUserValue: typeof Services.prefs.prefHasUserValue === "function"
          ? Services.prefs.prefHasUserValue(key)
          : true,
        value: readSetting(item.name, item.schema)
      });
    }
  } catch (error) {
    return { success: false, imported: [], rejected: ["preferences-unavailable"], ignored };
  }

  const imported = [];
  for (let index = 0; index < staged.length; index++) {
    const item = staged[index];
    const key = PREF_BRANCH + item.name;
    try {
      if (item.schema.type === "boolean") Services.prefs.setBoolPref(key, item.value);
      else if (item.schema.type === "integer") Services.prefs.setIntPref(key, item.value);
      else Services.prefs.setStringPref(key, item.value);
      imported.push(item.name);
    } catch (error) {
      rejected.push(item.name);
      const rollback = snapshots.slice(0, index + 1).reverse();
      for (const snapshot of rollback) {
        const restoreKey = PREF_BRANCH + snapshot.item.name;
        try {
          if (!snapshot.hadUserValue && typeof Services.prefs.clearUserPref === "function") {
            Services.prefs.clearUserPref(restoreKey);
          } else if (snapshot.item.schema.type === "boolean") {
            Services.prefs.setBoolPref(restoreKey, snapshot.value);
          } else if (snapshot.item.schema.type === "integer") {
            Services.prefs.setIntPref(restoreKey, snapshot.value);
          } else {
            Services.prefs.setStringPref(restoreKey, snapshot.value);
          }
        } catch (rollbackError) {
          rejected.push("rollback:" + snapshot.item.name);
        }
      }
      return { success: false, imported: [], rejected, ignored };
    }
  }
  return { success: true, imported, rejected, ignored };
}

window.zenPageSkipExportSettings = exportSettings;
window.zenPageSkipImportSettings = importSettings;
window.zenPageSkipPreviewSettings = previewSettings;
window.addEventListener("unload", () => {
  if (window.zenPageSkipExportSettings === exportSettings) delete window.zenPageSkipExportSettings;
  if (window.zenPageSkipImportSettings === importSettings) delete window.zenPageSkipImportSettings;
  if (window.zenPageSkipPreviewSettings === previewSettings) delete window.zenPageSkipPreviewSettings;
}, { once: true });

function getDebugEnabled() {
  try {
    return Services.prefs.getBoolPref(PREF_BRANCH + "debug-mode", false);
  } catch (error) {
    return false;
  }
}

const diagnosticEntries = [];
function sanitizeDiagnosticDetails(details) {
  const allowed = new Set([
    "reason", "direction", "tag", "score", "threshold", "accepted",
    "missing", "observedPages", "method", "valid", "errorName"
  ]);
  const safe = {};
  try {
    for (const [key, value] of Object.entries(details || {})) {
      if (!allowed.has(key)) continue;
      if (key === "missing" && Array.isArray(value)) {
        safe[key] = value.filter((item) => typeof item === "string").slice(0, 8);
      } else if (key === "observedPages" && Array.isArray(value)) {
        safe[key] = value.filter((item) => Number.isSafeInteger(item)).slice(0, 20);
      } else if (typeof value === "string" && value.length <= 64) {
        safe[key] = value;
      } else if (typeof value === "number" && Number.isFinite(value)) {
        safe[key] = value;
      } else if (typeof value === "boolean") {
        safe[key] = value;
      }
    }
  } catch (error) {
    return {};
  }
  return safe;
}

function debugLog(event, details = {}) {
  if (!getDebugEnabled()) return;
  try {
    const safeDetails = sanitizeDiagnosticDetails(details);
    const entry = `${Date.now()} ${event} ${JSON.stringify(safeDetails)}`;
    diagnosticEntries.push(entry);
    if (diagnosticEntries.length > 100) diagnosticEntries.shift();
    console.debug("[Zen Page Skip]", entry);
  } catch (error) {
    // Diagnostics must never interfere with pagination.
  }
}

function getDiagnostics() {
  return diagnosticEntries.join("\n");
}

window.zenPageSkipGetDiagnostics = getDiagnostics;
function createTroubleshootingReport() {
  const report = {
    product: "Zen Page Skip",
    version: MOD_VERSION,
    diagnosticsEnabled: getDebugEnabled(),
    browser: Services.appinfo ? {
      name: Services.appinfo.name || null,
      version: Services.appinfo.version || null
    } : null,
    generatedAt: new Date().toISOString(),
    diagnostics: getDebugEnabled() ? diagnosticEntries.slice(-50) : [],
    privacy: {
      pageContentIncluded: false,
      controlLabelsIncluded: false,
      hostnamesIncluded: false,
      urlsIncluded: false,
      queryParametersIncluded: false,
      fragmentsIncluded: false,
      telemetrySent: false
    }
  };
  if (!report.diagnosticsEnabled) {
    report.message = "Enable zen-page-skip.debug-mode, reproduce the issue, then generate the report again.";
  }
  return JSON.stringify(report, null, 2);
}

window.zenPageSkipCreateTroubleshootingReport = createTroubleshootingReport;

window.addEventListener("unload", () => {
  if (window.zenPageSkipGetDiagnostics === getDiagnostics) delete window.zenPageSkipGetDiagnostics;
  if (window.zenPageSkipCreateTroubleshootingReport === createTroubleshootingReport) delete window.zenPageSkipCreateTroubleshootingReport;
  if (window.zenPageSkipExplainPagination === explainPagination) delete window.zenPageSkipExplainPagination;
}, { once: true });

function getPaginationWords(direction) {
  const defaults = direction === 1 ? NEXT_TEXT : PREVIOUS_TEXT;
  const preference = direction === 1 ? "next-words" : "previous-words";
  try {
    const custom = Services.prefs.getStringPref(PREF_BRANCH + preference, "")
      .split(String.fromCharCode(10))
      .flatMap((line) => line.split(","))
      .map((word) => word.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 100);
    return [...new Set([...defaults, ...custom])];
  } catch (error) {
    return defaults;
  }
}

function isPreviewEnabled() {
  try {
    return Services.prefs.getBoolPref(PREF_BRANCH + "preview-before-navigation", false);
  } catch (error) {
    return false;
  }
}

function describeNavigationTarget(url, label = "page") {
  try {
    const target = new URL(url);
    return `${label}: ${target.origin}${target.pathname}`;
  } catch (error) {
    return label;
  }
}

function describeControlTarget(href, currentUrl, label) {
  try {
    return describeNavigationTarget(new URL(href, currentUrl).href, label);
  } catch (error) {
    debugLog("invalid-control-target", {});
    return label;
  }
}

function describeControlTargetUrl(href, currentUrl) {
  try {
    return new URL(href, currentUrl).href;
  } catch (error) {
    return null;
  }
}

function confirmNavigation(description) {
  if (!isPreviewEnabled()) return true;
  try {
    if (typeof Services.prompt?.confirm !== "function") {
      debugLog("preview-unavailable", { reason: "prompt-api-missing" });
      return false;
    }
    const confirmed = Services.prompt.confirm(window, "Zen Page Skip", `Navigate to ${description}?`);
    if (!confirmed) debugLog("navigation-cancelled", { reason: "user-cancelled" });
    return confirmed;
  } catch (error) {
    debugLog("preview-unavailable", { errorName: error?.name || "Error" });
    return false;
  }
}

function getConfidenceThreshold() {
  try {
    const value = Services.prefs.getIntPref(PREF_BRANCH + "confidence-threshold", 70);
    return Math.min(Math.max(value, 50), 150);
  } catch (error) {
    return 70;
  }
}

function getExcludedSelectors() {
  try {
    return Services.prefs.getStringPref(PREF_BRANCH + "excluded-selectors", "")
      .split(String.fromCharCode(10))
      .map((selector) => selector.trim())
      .filter(Boolean)
      .slice(0, 25);
  } catch (error) {
    return [];
  }
}

function isExcludedByUserSelector(element, document) {
  for (const selector of getExcludedSelectors()) {
    try {
      if (element.matches(selector) || element.closest(selector)) return true;
    } catch (error) {
      // Ignore invalid selectors without disabling the remaining rules.
    }
  }
  return false;
}

function isSiteDisabled(url) {
  let hostname;
  try {
    hostname = new URL(url).hostname.toLowerCase().replace(/\.+$/, "");
  } catch (error) {
    return false;
  }

  return getDisabledSites().some((rule) => {
    const wildcard = rule.startsWith("*.");
    const host = (wildcard ? rule.slice(2) : rule).replace(/\.+$/, "");
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(host)) return false;
    return wildcard ? hostname !== host && hostname.endsWith("." + host) : hostname === host;
  });
}

function getActiveTab() {
  return window.gBrowser?.selectedTab ?? null;
}

function getCurrentUrl() {
  try {
    return getActiveTab()?.linkedBrowser?.currentURI?.spec ?? null;
  } catch (error) {
    return null;
  }
}

function getPageDocument() {
  try {
    return getActiveTab()?.linkedBrowser?.contentDocument ?? null;
  } catch (error) {
    return null;
  }
}

function imageAltText(element) {
  try {
    return Array.from(element?.querySelectorAll?.("img[alt]") || [])
      .map((image) => image.getAttribute?.("alt") || "")
      .filter(Boolean)
      .join(" ");
  } catch (error) {
    return "";
  }
}

function normalizedText(element) {
  let labelledText = "";
  const labelledBy = element?.getAttribute("aria-labelledby");
  if (labelledBy && element.ownerDocument?.getElementById) {
    labelledText = labelledBy.split(/\s+/)
      .map((id) => element.ownerDocument.getElementById(id)?.textContent || "")
      .filter(Boolean)
      .join(" ");
  }
  return (element?.getAttribute("aria-label") || element?.getAttribute("title") || labelledText || element?.textContent || imageAltText(element) || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function hasRel(element, direction) {
  const rel = (element?.getAttribute("rel") || "").toLowerCase().split(/\s+/);
  return direction === 1 ? rel.includes("next") : rel.includes("prev") || rel.includes("previous");
}

function matchesWords(text, words) {
  return words.includes(text);
}

const PAGINATION_CONTEXT_SELECTOR = 'nav[aria-label*="pagination" i], [role="navigation"][aria-label*="pagination" i], nav[class*="pagination" i], [role="navigation"][class*="pagination" i], [class*="pagination" i], [id*="pagination" i], [class*="paging" i], [id*="paging" i], [class*="pagenavi" i], [id*="pagenavi" i], [class*="paginate" i], [id*="paginate" i], [class*="pager" i], [id*="pager" i]';

function isDisabled(element) {
  if (element.hasAttribute("disabled") ||
    element.hasAttribute("hidden") ||
    element.hidden === true ||
    element.inert === true ||
    element.getAttribute("aria-hidden") === "true" ||
    element.getAttribute("aria-disabled") === "true" ||
    element.getAttribute("aria-current") === "page" ||
    element.classList?.contains("disabled") === true) return true;
  // Head <link rel="next"> elements are metadata, never rendered: their
  // computed display is "none" and they have no layout box, so the
  // ancestor/computed-style checks below must not reject them.
  const isLinkElement = element.tagName?.toLowerCase() === "link";
  if (!isLinkElement) {
    try {
      if (element.closest?.('[aria-hidden="true"], [inert]')) return true;
    } catch (error) {
      return true;
    }
    try {
      const view = element.ownerDocument?.defaultView;
      const style = typeof view?.getComputedStyle === "function" ? view.getComputedStyle(element) : null;
      if (style && (style.visibility === "hidden" || style.visibility === "collapse" || style.display === "none")) return true;
    } catch (error) {
      return true;
    }
  }
  // Head <link rel="next"> / <link rel="prev"> elements are not rendered,
  // but are valid and preferred pagination metadata.
  return element.tagName?.toLowerCase() !== "link" && typeof element.getClientRects === "function" && element.getClientRects().length === 0;
}

function isInPaginationContext(element) {
  try {
    return Boolean(element.closest?.(PAGINATION_CONTEXT_SELECTOR));
  } catch (error) {
    return false;
  }
}

function isInExcludedWidgetContext(element) {
  try {
    return Boolean(element.closest('[role="tablist"], [aria-roledescription="carousel"], [class*="carousel" i], [id*="carousel" i], [class*="slider" i], [id*="slider" i], [class*="recommend" i], [id*="recommend" i], [class*="post-navigation" i], [id*="post-navigation" i], [class*="article-navigation" i], [id*="article-navigation" i]'));
  } catch (error) {
    return true;
  }
}

function isSafeNavigationControl(element, explicitlySelected = false) {
  const tag = element.tagName?.toLowerCase();
  const role = element.getAttribute("role");
  if (!["a", "button"].includes(tag) && role !== "button") return false;
  if (isDisabled(element) || element.hasAttribute("download")) return false;
  if (tag !== "a" && element.closest("form")) return false;
  if (element.getAttribute("aria-haspopup") || element.getAttribute("aria-expanded") === "true") return false;
  if (["dialog", "menuitem", "menuitemcheckbox", "menuitemradio"].includes(role)) return false;
  if (element.closest('dialog, [role="dialog"]')) return false;
  if (!explicitlySelected && isInExcludedWidgetContext(element)) return false;
  const label = normalizedText(element);
  const destructive = ["delete", "remove", "unsubscribe", "purchase", "buy", "pay", "submit", "confirm", "cancel", "logout", "log out", "sign out", "archive"];
  if (destructive.some((word) => label === word || label.startsWith(word + " ") || label.endsWith(" " + word))) return false;
  if (tag === "a") {
    const href = element.getAttribute("href")?.trim();
    if (!href) return false;
    // Reuse the same HTTP(S)-only, credential-free validation as direct
    // navigation. The dummy base only applies when neither the element's
    // document nor the current page provides a real base (unit-test mocks);
    // jumpInternal() revalidates against the real current URL before click().
    const base = element.ownerDocument?.baseURI || getCurrentUrl() || "https://zen-page-skip.invalid/";
    return Boolean(normalizeNavigationUrl(href, base));
  }
  return (explicitlySelected || isInPaginationContext(element)) && element.getAttribute("type")?.toLowerCase() !== "submit";
}

function findRelPaginationUrl(direction, document, currentUrl) {
  try {
    for (const link of Array.from(document.querySelectorAll('link[rel]'))) {
      if (!hasRel(link, direction) || isDisabled(link)) continue;
      const href = link.getAttribute("href")?.trim();
      if (!href || /^(?:javascript|data|vbscript):/i.test(href)) continue;
      const target = normalizeNavigationUrl(href, document.baseURI || currentUrl);
      const current = normalizeNavigationUrl(currentUrl);
      if (target && current && target !== current) return target;
    }
  } catch (error) {
    return null;
  }
  return null;
}

function canonicalizeHostname(hostname) {
  return String(hostname || "").toLowerCase().replace(/\.+$/, "");
}

function getSiteRule(url) {
  try {
    const raw = Services.prefs.getStringPref(PREF_BRANCH + "site-rules", "");
    if (!raw || raw.length > 8192) return null;
    const rules = JSON.parse(raw);
    if (!rules || typeof rules !== "object" || Array.isArray(rules)) return null;
    const hostname = canonicalizeHostname(new URL(url).hostname);
    const entries = Object.entries(rules).map(([pattern, rule]) => {
      const wildcard = String(pattern).startsWith("*.");
      const host = canonicalizeHostname(wildcard ? String(pattern).slice(2) : pattern);
      const matches = wildcard ? hostname !== host && hostname.endsWith("." + host) : hostname === host;
      return { pattern, rule, wildcard, host, matches };
    }).filter((entry) => entry.matches)
      .sort((a, b) => Number(a.wildcard) - Number(b.wildcard) || b.host.length - a.host.length || (a.pattern < b.pattern ? -1 : a.pattern > b.pattern ? 1 : 0));
    const rule = entries[0]?.rule;
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) return null;
    const cleanSelector = (value) => typeof value === "string" && value.length <= 512 ? value.trim() : "";
    const cleanWords = (value) => Array.isArray(value) ? value.filter((word) => typeof word === "string" && word.trim() && word.length <= 80).slice(0, 50).map((word) => word.trim().toLowerCase()) : [];
    return {
      nextSelector: cleanSelector(rule.nextSelector),
      previousSelector: cleanSelector(rule.previousSelector),
      nextWords: cleanWords(rule.nextWords),
      previousWords: cleanWords(rule.previousWords),
      confidenceThreshold: Number.isInteger(rule.confidenceThreshold) ? Math.min(Math.max(rule.confidenceThreshold, 50), 150) : null,
      infiniteScroll: rule.infiniteScroll === "allow" || rule.infiniteScroll === "block" ? rule.infiniteScroll : null,
      pageTemplate: typeof rule.pageTemplate === "string" && rule.pageTemplate.length <= 512 ? rule.pageTemplate : "",
      enabled: typeof rule.enabled === "boolean" ? rule.enabled : null,
      action: ["auto", "click", "url"].includes(rule.action) ? rule.action : "auto",
      hashMode: ["verify", "allow", "disable"].includes(rule.hashMode) ? rule.hashMode : "verify"
    };
  } catch (error) {
    debugLog("site-rules-invalid", {});
    return null;
  }
}

function isInfiniteScrollPage(document) {
  try {
    return Boolean(document.querySelector('[role="feed"], [data-infinite-scroll], [data-infinite-scroll-container], [class*="infinite-scroll" i], [id*="infinite-scroll" i]'));
  } catch (error) {
    return false;
  }
}

function hasExplicitPaginationContainer(document) {
  try {
    return Boolean(document.querySelector(PAGINATION_CONTEXT_SELECTOR));
  } catch (error) {
    return false;
  }
}

function shouldSkipInfiniteScroll(document, siteRule, direction = 1) {
  if (siteRule?.infiniteScroll === "block") return true;
  const selector = direction === 1 ? siteRule?.nextSelector : siteRule?.previousSelector;
  if (siteRule?.infiniteScroll === "allow" || selector) return false;
  return isInfiniteScrollPage(document) && !hasExplicitPaginationContainer(document);
}

function findPaginationControl(direction) {
  const currentUrl = getCurrentUrl();
  if (currentUrl && !normalizeNavigationUrl(currentUrl)) return null;
  const document = getPageDocument();
  if (!document) return null;

  const siteRule = getSiteRule(getCurrentUrl());
  const selector = direction === 1 ? siteRule?.nextSelector : siteRule?.previousSelector;
  if (selector) {
    try {
      const custom = document.querySelector(selector);
      if (!custom) {
        debugLog("site-selector-not-found", { reason: "no-match" });
      } else {
        const excluded = isExcludedByUserSelector(custom, document);
        if (isSafeNavigationControl(custom, true) && !excluded) {
          debugLog("site-selector-selected", { method: "site-selector" });
          return custom;
        }
        debugLog("site-selector-rejected", { reason: excluded ? "user-excluded-selector" : "unsafe-control" });
      }
    } catch (error) {
      debugLog("site-selector-invalid", {});
    }
  }
  const extraWords = direction === 1 ? siteRule?.nextWords : siteRule?.previousWords;
  const words = [...getPaginationWords(direction), ...(extraWords || [])];
  const symbols = direction === 1 ? NEXT_SYMBOLS : PREVIOUS_SYMBOLS;
  const candidates = Array.from(document.querySelectorAll('a, button, [role="button"]'));
  const scored = [];
  const threshold = siteRule?.confidenceThreshold ?? getConfidenceThreshold();

  for (const element of candidates) {
    const text = normalizedText(element);
    if (!isSafeNavigationControl(element)) {
      debugLog("candidate-rejected", { tag: element.tagName, reason: "unsafe-control" });
      continue;
    }
    if (isExcludedByUserSelector(element, document)) {
      debugLog("candidate-rejected", { tag: element.tagName, reason: "user-excluded-selector" });
      continue;
    }

    const bareText = text.replace(/[>»›→<«‹←]/g, "").replace(/\s+/g, " ").trim();
    const exactLabel = matchesWords(text, words) || (bareText !== text && matchesWords(bareText, words));
    const symbolLabel = symbols.includes(text);
    const inPagination = isInPaginationContext(element);
    const rel = hasRel(element, direction);
    const metadata = `${element.className || ""} ${element.id || ""}`.toLowerCase();
    const directionalMetadata = new RegExp(direction === 1 ? "(?:^|[-_ ])next(?:$|[-_ ])" : "(?:^|[-_ ])(?:prev|previous)(?:$|[-_ ])").test(metadata);
    const specificLabel = text.includes("page");

    if (!rel && !inPagination && !directionalMetadata && !specificLabel) {
      debugLog("candidate-rejected", { tag: element.tagName, reason: "no-pagination-context" });
      continue;
    }
    if (!exactLabel && !symbolLabel && !rel && !directionalMetadata) {
      debugLog("candidate-rejected", { tag: element.tagName, reason: "no-directional-signal" });
      continue;
    }

    let score = 0;
    if (rel) score += 120;
    if (exactLabel) score += specificLabel ? 70 : 45;
    if (symbolLabel) score += 35;
    if (inPagination) score += 35;
    if (directionalMetadata) score += 25;
    if (element.tagName === "A" && element.getAttribute("href")) score += 10;
    const accepted = score >= threshold;
    debugLog("candidate-scored", { tag: element.tagName, score, threshold, accepted });
    if (accepted) scored.push({ element, score });
  }

  scored.sort((a, b) => b.score - a.score);
  const selected = scored[0]?.element ?? null;
  debugLog(selected ? "control-selected" : "no-control-selected", selected ? { tag: selected.tagName, method: "automatic" } : {});
  return selected;
}
function showNotificationToast(message, duration) {
  try {
    const notificationBox = window.gBrowser.getNotificationBox();
    notificationBox.getNotificationWithValue(TOAST_ID)?.close();
    const notification = notificationBox.appendNotification(TOAST_ID, {
      label: message,
      priority: notificationBox.PRIORITY_INFO_MEDIUM
    });
    window.setTimeout(() => notification?.close(), duration);
    return true;
  } catch (error) {
    console.warn("[Zen Page Skip] Notification unavailable:", error);
    return false;
  }
}

let toastGeneration = 0;

function showNativeToast(message, duration) {
  const generation = ++toastGeneration;
  const zenUI = window.gZenUIManager;
  if (typeof zenUI?.showToast !== "function") return false;

  const applyMessage = () => {
    try {
      const container = document.getElementById("zen-toast-container");
      const toast = Array.from(container?.children || []).find((item) => item._messageId === TOAST_ID);
      const label = toast?.querySelector("label");
      if (!label) return false;
      label.removeAttribute("data-l10n-id");
      label.removeAttribute("data-l10n-args");
      label.textContent = message;
      return true;
    } catch (error) {
      return false;
    }
  };

  try {
    const result = zenUI.showToast(TOAST_ID, { timeout: duration });
    if (result && typeof result.then === "function") {
      applyMessage();
      result.then(() => {
        if (generation !== toastGeneration || window.closed) return;
        if (!applyMessage()) showNotificationToast(message, duration);
      }).catch(() => {
        if (generation === toastGeneration && !window.closed) showNotificationToast(message, duration);
      });
      return true;
    }
    return applyMessage();
  } catch (error) {
    debugLog("native-toast-unavailable", { errorName: error?.name || "Error" });
    return false;
  }
}

window.addEventListener("unload", () => {
  toastGeneration++;
}, { once: true });

function showToast(message) {
  try {
    if (!getToastEnabled()) {
      toastGeneration++;
      return;
    }
    const duration = getToastDuration();
    if (showNativeToast(message, duration)) return;
    showNotificationToast(message, duration);
  } catch (error) {
    // A broken host toast API must never escape into pagination error handling.
    showNotificationToast(message, TOAST_DURATION_MS);
  }
}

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

function navigate(tab, url) {
  const browser = tab?.linkedBrowser;
  lastNavigationWasHash = false;
  const currentUrl = browser?.currentURI?.spec;
  const normalizedTarget = normalizeNavigationUrl(url, currentUrl);
  const normalizedCurrent = normalizeNavigationUrl(currentUrl);
  if (!normalizedTarget) {
    debugLog("navigation-rejected", { reason: "invalid-or-unsafe-url" });
    return false;
  }
  if (normalizedCurrent && normalizedTarget === normalizedCurrent) {
    debugLog("navigation-rejected", { reason: "self-navigation" });
    return false;
  }
  if (browser && isPendingNavigationCycle(browser, normalizedTarget)) return false;
  url = normalizedTarget;
  if (currentUrl && isHashOnlyNavigation(currentUrl, url)) {
    lastNavigationWasHash = true;
    const mode = getSiteRule(currentUrl)?.hashMode || "verify";
    if (mode === "disable") {
      showToast("Hash pagination disabled for this site");
      return false;
    }
    if (!navigateHashTarget(tab, url, mode)) {
      showToast("Hash navigation unavailable");
      return false;
    }
    return true;
  }

  const compatibility = getNavigationCompatibility(tab);
  if (!compatibility.compatible) {
    debugLog("navigation-api-unavailable", { missing: compatibility.missing });
    return false;
  }

  const principal = Services.scriptSecurityManager.getSystemPrincipal();
  const options = { triggeringPrincipal: principal };
  try {
    if (typeof browser.loadURI === "function") {
      const pending = beginPendingNavigation(browser, currentUrl, url);
      try {
        browser.loadURI(Services.io.newURI(url), options);
        return true;
      } catch (error) {
        clearPendingNavigation(browser, pending);
        throw error;
      }
    }
  } catch (error) {
    debugLog("loadURI-failed", { errorName: error?.name || "Error" });
  }

  try {
    if (typeof browser.fixupAndLoadURIString === "function") {
      const pending = beginPendingNavigation(browser, currentUrl, url);
      try {
        browser.fixupAndLoadURIString(url, options);
        return true;
      } catch (error) {
        clearPendingNavigation(browser, pending);
        throw error;
      }
    }
  } catch (error) {
    debugLog("fixup-navigation-failed", { errorName: error?.name || "Error" });
  }
  return false;
}

function jumpToPage() {
  if (isCurrentTabPaused()) {
    showToast("Pagination paused for this tab");
    return false;
  }
  try {
    jumpToPageInternal();
  } catch (error) {
    debugLog("jump-to-page-failed-safely", { errorName: error?.name || "Error" });
    showToast("Jump failed safely; see local diagnostics");
  }
}

function jumpToPageInternal() {
  const tab = getActiveTab();
  const url = getCurrentUrl();
  if (!tab || !url) {
    showToast("No active page");
    return;
  }
  if (!normalizeNavigationUrl(url)) {
    showToast("Pagination is not supported on this page");
    return;
  }
  if (isSiteDisabled(url)) {
    showToast("Zen Page Skip disabled on this site");
    return;
  }
  if (getSiteRule(url)?.enabled === false) {
    showToast("Disabled by this site's rule");
    return;
  }
  if (typeof Services.prompt?.prompt !== "function") {
    showToast("Page-number prompt unavailable");
    return;
  }

  const input = { value: "" };
  let accepted = false;
  try {
    accepted = Services.prompt.prompt(window, "Zen Page Skip", "Enter the page number:", input, null, null);
  } catch (error) {
    debugLog("page-prompt-failed", { errorName: error?.name || "Error" });
    showToast("Page-number prompt unavailable");
    return;
  }
  if (!accepted) return;

  const value = String(input.value || "").trim();
  const page = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(page) || page < 1 || page > 1000000) {
    showToast("Enter a valid positive page number");
    return;
  }
  const target = getSpecificPageUrl(url, page) || getObservedPageUrl(url, page, getPageDocument());
  if (!target) {
    showToast("No supported page-number URL pattern found");
    return;
  }
  if (target === url) {
    showToast("Already on that page");
    return;
  }
  if (!confirmNavigation(describeNavigationTarget(target))) {
    showToast("Navigation cancelled");
    return;
  }
  if (!navigate(tab, target)) {
    if (!lastNavigationWasHash) showToast("Navigation unavailable in this browser");
    return;
  }
  if (!lastNavigationWasHash) showToast("Going to page " + page);
}

const pausedTabs = new WeakSet();

function isCurrentTabPaused() {
  const tab = getActiveTab();
  return Boolean(tab && pausedTabs.has(tab));
}

function toggleCurrentTabPause() {
  const tab = getActiveTab();
  if (!tab) {
    showToast("No active tab");
    return false;
  }
  const paused = pausedTabs.has(tab);
  if (paused) pausedTabs.delete(tab);
  else pausedTabs.add(tab);
  debugLog("tab-pause-changed", { reason: paused ? "resumed" : "paused" });
  showToast(paused ? "Pagination resumed for this tab" : "Pagination paused for this tab");
  return !paused;
}

function jump(direction) {
  if (isCurrentTabPaused()) {
    showToast("Pagination paused for this tab");
    return false;
  }
  try {
    jumpInternal(direction);
  } catch (error) {
    debugLog("navigation-failed-safely", { direction: direction === 1 ? "next" : "previous", errorName: error?.name || "Error" });
    showToast("Pagination failed safely; see local diagnostics");
  }
}

function jumpInternal(direction) {
  if (direction !== 1 && direction !== -1) {
    debugLog("navigation-aborted", { reason: "invalid-direction" });
    return;
  }
  debugLog("navigation-requested", { direction: direction === 1 ? "next" : "previous" });
  const tab = getActiveTab();
  const url = getCurrentUrl();

  if (!tab || !url) {
    debugLog("navigation-aborted", { reason: "no-active-page" });
    showToast("No active page");
    return;
  }

  if (!normalizeNavigationUrl(url)) {
    debugLog("navigation-aborted", { reason: "unsupported-page" });
    showToast("Pagination is not supported on this page");
    return;
  }

  if (isSiteDisabled(url)) {
    debugLog("navigation-aborted", { reason: "site-disabled" });
    showToast("Zen Page Skip disabled on this site");
    return;
  }

  const siteRule = getSiteRule(url);
  if (siteRule?.enabled === false) {
    showToast("Disabled by this site's rule");
    return;
  }

  const document = getPageDocument();
  const action = siteRule?.action || "auto";
  if (document && action !== "click") {
    const relUrl = findRelPaginationUrl(direction, document, url);
    if (relUrl) {
      const targetDescription = describeNavigationTarget(relUrl);
      if (!confirmNavigation(targetDescription)) {
        showToast("Navigation cancelled");
        return;
      }
      debugLog("head-rel-navigation", { method: "document-rel" });
      if (!navigate(tab, relUrl)) {
        if (!lastNavigationWasHash) showToast("Navigation unavailable in this browser");
        return;
      }
      if (!lastNavigationWasHash) showToast(direction === 1 ? "Going to next page" : "Going to previous page");
      return;
    }
  }

  if (document && shouldSkipInfiniteScroll(document, siteRule, direction)) {
    debugLog("navigation-aborted", { reason: "infinite-scroll-page" });
    showToast("Infinite-scroll page detected; no numbered pagination found");
    return;
  }

  const control = action === "url" ? null : findPaginationControl(direction);
  if (action === "click" && !control) {
    showToast("No configured pagination control found");
    return;
  }

  if (control) {
    const label = normalizedText(control) || "pagination control";
    const href = control.getAttribute("href");
    const targetDescription = href ? describeControlTarget(href, document?.baseURI || url, label) : label;
    const controlTarget = href ? normalizeNavigationUrl(href, document?.baseURI || url) : null;
    if (href && !controlTarget) {
      showToast("Unsafe pagination destination blocked");
      return;
    }
    if (controlTarget && controlTarget === normalizeNavigationUrl(url)) {
      showToast("Pagination control points to the current page");
      return;
    }
    const hashOnly = controlTarget ? isHashOnlyNavigation(url, controlTarget) : false;
    const hashMode = siteRule?.hashMode || "verify";
    if (hashOnly && hashMode === "disable") {
      showToast("Hash pagination disabled for this site");
      return;
    }
    const beforeHashSignature = hashOnly ? getPageContentSignature(document) : null;
    if (!confirmNavigation(targetDescription)) {
      showToast("Navigation cancelled");
      return;
    }
    try {
      control.scrollIntoView({ block: "nearest", behavior: "instant" });
    } catch (error) {
      debugLog("control-scroll-failed", { errorName: error?.name || "Error" });
    }
    try {
      control.click();
      if (hashOnly) {
        if (hashMode === "allow") showToast("Fragment changed; page content may not have changed");
        else monitorHashContentChange(beforeHashSignature, tab, document);
      } else {
        showToast(direction === 1 ? "Going to next page" : "Going to previous page");
      }
    } catch (error) {
      debugLog("control-click-failed", { errorName: error?.name || "Error" });
      showToast("Pagination control could not be activated");
    }
    return;
  }

  const nextUrl = getNumberedPageUrl(url, direction);

  if (nextUrl) {
    const validation = validateNumberedFallback(url, nextUrl, document);
    if (!validation.valid) {
      debugLog("numbered-fallback-rejected", validation);
      showToast("No further numbered page detected");
      return;
    }
    const targetDescription = describeNavigationTarget(nextUrl);
    if (!confirmNavigation(targetDescription)) {
      showToast("Navigation cancelled");
      return;
    }
    debugLog("url-fallback", { method: "numbered-url" });
    if (!navigate(tab, nextUrl)) {
      if (!lastNavigationWasHash) showToast("Navigation unavailable in this browser");
      return;
    }
    if (!lastNavigationWasHash) showToast(direction === 1 ? "Going to next page" : "Going to previous page");
    return;
  }

  debugLog("navigation-aborted", { reason: "no-pagination-target" });
  showToast(direction === 1 ? "No next page found" : "No previous page found");
}

function getMatchedSiteRulePattern(url) {
  try {
    const hostname = new URL(url).hostname.toLowerCase().replace(/\.+$/, "");
    const raw = Services.prefs.getStringPref(PREF_BRANCH + "site-rules", "");
    if (!raw || raw.length > 8192) return null;
    const rules = JSON.parse(raw);
    if (!rules || typeof rules !== "object" || Array.isArray(rules)) return null;
    const canonical = canonicalizeHostname(hostname);
    return Object.keys(rules).map((pattern) => {
      const wildcard = pattern.startsWith("*.");
      const host = canonicalizeHostname(wildcard ? pattern.slice(2) : pattern);
      const matches = wildcard ? canonical !== host && canonical.endsWith("." + host) : canonical === host;
      return { pattern, wildcard, host, matches };
    }).filter((entry) => entry.matches)
      .sort((a, b) => Number(a.wildcard) - Number(b.wildcard) || b.host.length - a.host.length || (a.pattern < b.pattern ? -1 : a.pattern > b.pattern ? 1 : 0))[0]?.pattern || null;
  } catch (error) {
    return null;
  }
}

function explainPagination(direction = 1) {
  if (direction !== 1 && direction !== -1) {
    return { success: false, direction: null, method: null, target: null, reason: "invalid-direction", matchedRule: null };
  }
  const tab = getActiveTab();
  const url = getCurrentUrl();
  const normalizedUrl = normalizeNavigationUrl(url);
  const directionName = direction === 1 ? "next" : "previous";
  if (!tab || !url) {
    return { success: false, direction: directionName, method: null, target: null, reason: "no-active-page", matchedRule: null };
  }
  if (!normalizedUrl) {
    return { success: false, direction: directionName, method: null, target: null, reason: "unsupported-page", matchedRule: null };
  }
  if (isCurrentTabPaused()) {
    return { success: false, direction: directionName, method: null, target: null, reason: "tab-paused", matchedRule: null };
  }
  if (isSiteDisabled(normalizedUrl)) {
    return { success: false, direction: directionName, method: null, target: null, reason: "site-disabled", matchedRule: null };
  }

  const siteRule = getSiteRule(normalizedUrl);
  if (siteRule?.enabled === false) {
    return { success: false, direction: directionName, method: null, target: null, reason: "site-rule-disabled", matchedRule: { pattern: getMatchedSiteRulePattern(normalizedUrl) } };
  }
  const selector = direction === 1 ? siteRule?.nextSelector : siteRule?.previousSelector;
  const words = direction === 1 ? siteRule?.nextWords : siteRule?.previousWords;
  const matchedRule = siteRule ? {
    pattern: getMatchedSiteRulePattern(normalizedUrl),
    action: siteRule.action,
    selector: selector || null,
    customWordCount: words?.length || 0,
    confidenceThreshold: siteRule.confidenceThreshold,
    hashMode: siteRule.hashMode
  } : null;
  const document = getPageDocument();

  if (document) {
    const action = siteRule?.action || "auto";
    const relUrl = action === "click" ? null : findRelPaginationUrl(direction, document, normalizedUrl);
    if (relUrl) {
      const hashOnly = isHashOnlyNavigation(normalizedUrl, relUrl);
      if (hashOnly && siteRule?.hashMode === "disable") return { success: false, direction: directionName, method: "document-rel", target: relUrl, action: "navigate", hashOnly, reason: "hash-pagination-disabled", matchedRule };
      if (!hashOnly && !getNavigationCompatibility(tab).compatible) return { success: false, direction: directionName, method: "document-rel", target: relUrl, action: "navigate", hashOnly, reason: "navigation-unavailable", matchedRule };
      return { success: true, direction: directionName, method: "document-rel", target: relUrl, action: "navigate", hashOnly, reason: null, matchedRule };
    }
  }

  if (document && shouldSkipInfiniteScroll(document, siteRule, direction)) {
    return { success: false, direction: directionName, method: null, target: null, reason: "infinite-scroll-page", matchedRule };
  }

  const action = siteRule?.action || "auto";
  const control = action === "url" ? null : findPaginationControl(direction);
  if (control) {
    const href = control.getAttribute("href");
    const target = href ? normalizeNavigationUrl(href, document?.baseURI || normalizedUrl) : null;
    if (href && !target) {
      return { success: false, direction: directionName, method: null, target: null, reason: "unsafe-control-target", matchedRule };
    }
    let method = "automatic-control";
    if (selector && document) {
      try {
        if (document.querySelector(selector) === control) method = "site-selector";
      } catch (error) {}
    }
    if (target && target === normalizedUrl) {
      return { success: false, direction: directionName, method, target, action: "click", hashOnly: false, reason: "self-navigation", matchedRule };
    }
    const hashOnly = target ? isHashOnlyNavigation(normalizedUrl, target) : false;
    if (hashOnly && siteRule?.hashMode === "disable") {
      return { success: false, direction: directionName, method, target, action: "click", hashOnly, reason: "hash-pagination-disabled", matchedRule };
    }
    return { success: true, direction: directionName, method, target, action: "click", hashOnly, reason: null, matchedRule };
  }

  if (action === "click") {
    return { success: false, direction: directionName, method: "site-rule-click", target: null, action: "click", reason: "configured-control-not-found", matchedRule };
  }
  const nextUrl = getNumberedPageUrl(normalizedUrl, direction);
  if (!nextUrl) {
    return { success: false, direction: directionName, method: null, target: null, reason: "no-pagination-target", matchedRule };
  }
  const numberedHashOnly = isHashOnlyNavigation(normalizedUrl, nextUrl);
  if (numberedHashOnly && siteRule?.hashMode === "disable") return { success: false, direction: directionName, method: "numbered-url", target: nextUrl, action: "navigate", hashOnly: true, reason: "hash-pagination-disabled", matchedRule };
  const validation = validateNumberedFallback(normalizedUrl, nextUrl, document);
  if (!validation.valid) {
    return { success: false, direction: directionName, method: "numbered-url", target: null, reason: validation.reason || "numbered-url-rejected", matchedRule };
  }
  if (!numberedHashOnly && !getNavigationCompatibility(tab).compatible) {
    return { success: false, direction: directionName, method: "numbered-url", target: nextUrl, action: "navigate", hashOnly: false, reason: "navigation-unavailable", matchedRule };
  }
  return { success: true, direction: directionName, method: "numbered-url", target: nextUrl, action: "navigate", hashOnly: numberedHashOnly, reason: null, matchedRule };
}

window.zenPageSkipExplainPagination = explainPagination;

function toggleCurrentSite() {
  const url = getCurrentUrl();
  if (!url) {
    showToast("No active page");
    return false;
  }
  if (isSiteDisabled(url)) {
    showToast("Remove this host from Disabled sites before toggling it");
    return false;
  }

  let hostname;
  let rules;
  try {
    hostname = canonicalizeHostname(new URL(url).hostname);
    const raw = Services.prefs.getStringPref(PREF_BRANCH + "site-rules", "");
    if (raw.length > 8192) throw new Error("site-rules-too-large");
    rules = raw ? JSON.parse(raw) : {};
    if (!rules || typeof rules !== "object" || Array.isArray(rules)) throw new Error("invalid-site-rules");
  } catch (error) {
    debugLog("site-toggle-failed", { reason: "invalid-site-rules" });
    showToast("Could not toggle this site's pagination; check its site rules");
    return false;
  }

  if (!hostname) {
    showToast("Pagination is not supported on this page");
    return false;
  }
  const currentRule = getSiteRule(url);
  const enabled = currentRule?.enabled === false;
  // Merge any exact-host keys that canonicalize to this hostname (for
  // example "EXAMPLE.test." or "example.test.") so writing the canonical
  // key does not lose settings or leave a duplicate rule that could win
  // precedence. Wildcard keys are intentionally left untouched: toggling
  // while a wildcard rule applies creates an exact-host override.
  let existing = {};
  for (const key of Object.keys(rules)) {
    if (key.startsWith("*.")) continue;
    if (canonicalizeHostname(key) !== hostname) continue;
    const value = rules[key];
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      showToast("Could not toggle this site's pagination; check its site rules");
      return false;
    }
    existing = { ...existing, ...value };
    delete rules[key];
  }
  rules[hostname] = { ...existing, enabled };
  const serialized = JSON.stringify(rules);
  if (serialized.length > 8192) {
    showToast("Site rules are full; remove an old rule before toggling this site");
    return false;
  }
  try {
    Services.prefs.setStringPref(PREF_BRANCH + "site-rules", serialized);
    debugLog("site-toggle-changed", { reason: enabled ? "enabled" : "disabled" });
    showToast(enabled ? "Pagination enabled for this site" : "Pagination paused for this site");
    return true;
  } catch (error) {
    debugLog("site-toggle-failed", { reason: "preference-write-failed" });
    showToast("Could not save this site's pagination state");
    return false;
  }
}

function isEditable(target) {
  if (!target) return false;
  if (target.ownerDocument?.designMode?.toLowerCase() === "on") return true;
  try {
    const editable = target.closest?.("[contenteditable]");
    if (editable && editable.getAttribute?.("contenteditable")?.toLowerCase() !== "false") return true;
  } catch (error) {
    return true;
  }
  const tag = target.tagName?.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select";
}

function isInHiddenContext(target) {
  if (!target) return false;
  try {
    return Boolean(target.closest?.('[aria-hidden="true"], [inert], [hidden]'));
  } catch (error) {
    return true;
  }
}

const SUPPORTED_NAMED_KEYS = new Set([
  "escape", "enter", "tab", "backspace", "delete", "insert", "home", "end",
  "pageup", "pagedown", "arrowleft", "arrowright", "arrowup", "arrowdown",
  "capslock", "numlock", "scrolllock", "pause", "printscreen", "contextmenu"
]);

function isSupportedShortcutKey(key) {
  if (!key) return false;
  if (key.length === 1) return true;
  if (SUPPORTED_NAMED_KEYS.has(key)) return true;
  const fnMatch = /^f(\d{1,2})$/.exec(key);
  if (fnMatch) {
    const number = Number(fnMatch[1]);
    return number >= 1 && number <= 24;
  }
  return false;
}

function parseShortcut(shortcut) {
  if (typeof shortcut !== "string" || !shortcut.trim()) return null;
  const parts = shortcut.split("+").map((part) => part.trim().toLowerCase());
  if (parts.some((part) => !part)) return null;

  const modifiers = {
    ctrl: ["ctrl", "control"],
    alt: ["alt", "option"],
    shift: ["shift"],
    meta: ["meta", "cmd", "command", "super", "win", "windows"]
  };
  const parsed = { ctrl: false, alt: false, shift: false, meta: false, key: "" };
  for (const part of parts.slice(0, -1)) {
    const modifier = Object.keys(modifiers).find((name) => modifiers[name].includes(part));
    if (!modifier || parsed[modifier]) return null;
    parsed[modifier] = true;
  }

  const aliases = {
    esc: "escape", return: "enter", spacebar: " ", space: " ",
    left: "arrowleft", right: "arrowright", up: "arrowup", down: "arrowdown",
    plus: "+", minus: "-", equal: "=", comma: ",", period: ".", slash: "/",
    semicolon: ";", quote: "'", backslash: "\\", backtick: "`",
    bracketleft: "[", bracketright: "]"
  };
  parsed.key = aliases[parts.at(-1)] || parts.at(-1);
  if (["ctrl", "control", "alt", "option", "shift", "meta", "cmd", "command", "super", "win", "windows"].includes(parsed.key)) return null;
  if (!isSupportedShortcutKey(parsed.key)) return null;
  return parsed;
}

function shortcutSignature(shortcut) {
  const parsed = parseShortcut(shortcut);
  return parsed ? JSON.stringify(parsed) : null;
}

function getShortcutWarnings() {
  const shortcuts = getShortcuts();
  const entries = [
    ["next-page", shortcuts.next],
    ["previous-page", shortcuts.previous],
    ["jump-to-page", shortcuts.jump],
    ["toggle-current-site", shortcuts.toggleSite],
    ["toggle-current-tab", shortcuts.toggleTab]
  ];
  const warnings = [];
  for (const entry of entries) {
    if (entry[1] && !parseShortcut(entry[1])) warnings.push("Invalid " + entry[0] + " shortcut: " + entry[1]);
  }
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const first = shortcutSignature(entries[i][1]);
      const second = shortcutSignature(entries[j][1]);
      if (first && first === second) warnings.push(entries[i][0] + " and " + entries[j][0] + " shortcuts are identical.");
    }
  }
  const reserved = [
    "Ctrl+T", "Ctrl+W", "Ctrl+N", "Ctrl+Q", "Ctrl+L", "Ctrl+R", "Ctrl+F", "Ctrl+H", "Ctrl+J",
    "Ctrl+Shift+T", "Ctrl+Shift+P", "Ctrl+Tab", "Ctrl+Shift+Tab", "Alt+Left", "Alt+Right",
    "Meta+T", "Meta+W", "Meta+N", "Meta+Q", "Meta+L", "Meta+R", "Meta+F", "Meta+H", "Meta+J",
    "Meta+Shift+T", "Meta+Shift+P"
  ];
  const reservedSignatures = new Set(reserved.map(shortcutSignature));
  for (const entry of entries) {
    const signature = shortcutSignature(entry[1]);
    if (signature && reservedSignatures.has(signature)) warnings.push(entry[0] + " shortcut " + entry[1] + " conflicts with a common browser shortcut.");
  }
  return warnings;
}
function reportShortcutWarnings() {
  for (const warning of getShortcutWarnings()) console.warn("[Zen Page Skip]", warning);
}

window.zenPageSkipGetShortcutWarnings = getShortcutWarnings;
window.addEventListener("unload", () => {
  if (window.zenPageSkipGetShortcutWarnings === getShortcutWarnings) delete window.zenPageSkipGetShortcutWarnings;
}, { once: true });

function matches(event, shortcut) {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return false;
  let eventKey = event.key?.toLowerCase();
  const eventAliases = {
    esc: "escape", return: "enter", spacebar: " ", space: " ",
    left: "arrowleft", right: "arrowright", up: "arrowup", down: "arrowdown"
  };
  if (eventKey && eventAliases[eventKey]) eventKey = eventAliases[eventKey];
  const keyMatches = eventKey === parsed.key ||
    (parsed.key === "]" && event.code === "BracketRight") ||
    (parsed.key === "[" && event.code === "BracketLeft");
  return keyMatches &&
    event.altKey === parsed.alt &&
    event.ctrlKey === parsed.ctrl &&
    event.metaKey === parsed.meta &&
    event.shiftKey === parsed.shift;
}

function onKeyDown(event) {
  if (event.isComposing || event.keyCode === 229 || isEditable(event.target) || isInHiddenContext(event.target)) return;

  const shortcuts = getShortcuts();

  if (matches(event, shortcuts.next)) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || isCooldownActive()) return;
    jump(1);
    return;
  }

  if (matches(event, shortcuts.previous)) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || isCooldownActive()) return;
    jump(-1);
    return;
  }

  if (matches(event, shortcuts.jump)) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || isCooldownActive()) return;
    jumpToPage();
    return;
  }

  if (matches(event, shortcuts.toggleSite)) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || isCooldownActive()) return;
    toggleCurrentSite();
    return;
  }

  if (matches(event, shortcuts.toggleTab)) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat || isCooldownActive()) return;
    toggleCurrentTabPause();
  }
}

observeShortcutPreferences();
reportShortcutWarnings();
window.addEventListener("keydown", onKeyDown, true);
window.addEventListener("unload", () => {
  window.removeEventListener("keydown", onKeyDown, true);
}, { once: true });
