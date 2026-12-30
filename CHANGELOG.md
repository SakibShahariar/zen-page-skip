# Changelog

All notable changes to Zen Page Skip are documented here. This project follows
semantic versioning for the Sine mod manifest in `theme.json`.

## 0.27.7 - 2026-12-30

### Fixed

- Jump-to-page now works from first listing pages whose URL has no page
  segment (for example a WordPress home page or a sextb genre listing): when
  the current URL matches no built-in pattern, the target is built from a
  same-origin numbered page link already present in the document.
- Pagination controls whose only text is an image `alt` (icon-only image
  links) are recognized by that alt text.
- A control whose `scrollIntoView` throws no longer aborts the click.
- Hostname canonicalization strips any number of trailing dots, and a
  doubled-backslash regex that never matched a trailing dot in the
  matched-rule diagnostic is fixed.

## 0.27.6 - 2026-12-29

### Fixed

- Listing sites that paginate with `/pg-2`-style URLs (for example
  sextb.net genre pages, which also use `Next ›` / `‹ Prev` anchors inside
  `ul.pagination`) are now supported: `/pg-N` is a built-in numbered pattern
  for next/previous fallback and jump-to-page, so pagination works from
  `/pg-N` pages even when no usable directional control is selected. The
  first listing page without a `/pg-1` segment still relies on its Next
  control.

## 0.27.5 - 2026-12-28

### Fixed

- Head `<link rel="next">`/`rel="prev"` pagination (for example on
  WordPress/GeneratePress sites such as jav.guru) was being rejected: the
  computed-style hidden check introduced for controls also matched link
  elements, whose computed `display` is always `none`. Link metadata is now
  exempt from the ancestor/computed-style checks again.
- Pagination containers using `paging`/`pagenavi`/`paginate` class or id
  names (for example `nav.paging-navigation`) are now recognized as
  pagination context, labels such as `Next →` match by their bare
  directional text, and XenForo-style `/page-2` URLs are supported as a
  numbered pagination pattern.

## 0.27.4 - 2026-12-28

First tagged GitHub release, consolidating the 0.27.1–0.27.3 changes below.
The Sine manifest now carries an explicit `updatedAt` timestamp so Sine can
detect this update for installed copies, and release packaging fails if the
manifest version or `updatedAt` is missing or invalid. No script behavior
changes relative to 0.27.3.

## 0.27.3 - 2026-12-28

### Fixed

- Settings imports reject site rules whose hostnames duplicate after
  canonicalization (for example `EXAMPLE.test` alongside `example.test`),
  and equal-specificity rule precedence now uses a locale-independent
  tie-break instead of environment-dependent string collation.

## 0.27.2 - 2026-12-27

### Fixed

- Settings imports now reject duplicate JSON object keys (including
  escape-equivalent keys) instead of silently collapsing them (#44).
- The pagination inspector reports `navigation-unavailable` instead of
  success when the browser navigation APIs execution needs are missing;
  built-in numbered pagination no longer generates page 1,000,001, invalid
  jump directions are ignored, and credential-bearing custom page templates
  and observed page links cannot validate a numbered fallback.
- Infinite-scroll and excluded-widget detection match class/id substrings
  case-insensitively, and punctuation shortcut names such as `Plus` and
  `Comma` are accepted.

## 0.27.1 - 2026-12-25

### Fixed

- Path-based pagination (`/page/3`) now reads the correct capture group; zero
  and unsafe-integer page values are rejected consistently (#47).
- Settings import accepts wildcard host rules such as `*.example.test` and
  round-trips them through export/import (#48).
- Anchor pagination controls are validated as credential-free HTTP(S) URLs
  before being clicked, and pagination does not run on internal browser
  pages; same-document fragment controls still work (#49).
- Site-rule precedence is deterministic (exact host before wildcard), and
  hostnames are canonicalized (case, trailing dot) when matching and when
  the current-site toggle writes rules (#50).
- Hash-pagination verification is bound to the originating tab/document,
  polls briefly instead of using a single fixed sample, detects same-length
  content changes anywhere in the page text, and reports an inconclusive
  result when the originating tab or document is gone (#51).
- Superseded asynchronous native toasts (including after window unload) no
  longer overwrite newer feedback; the current request still falls back to
  the notification bar on failure (#52).
- Infinite-scroll protection recognizes `div`/`ul` pagination containers
  consistently with control detection and applies custom-selector overrides
  only to the configured direction (#53).
- A site rule with `action: "click"` is no longer bypassed by document
  `rel=next/prev` links (#54).
- The pagination inspector now honors hash restrictions, self-navigation,
  tab pause, and unsupported pages the same way execution does (#55).
- Keyboard shortcuts handle contenteditable-false islands, aria-hidden/inert
  and CSS-hidden contexts, IME composition, key repeat, and cooldown
  consistently; misspelled shortcut key names are rejected and the keydown
  listener is removed on unload (#56).

### Notes

- Automated regression coverage only: live Zen/Sine behavior on real sites
  remains unverified. See `docs/COMPATIBILITY.md`.
- No minimum supported Zen or Sine version is claimed yet.
