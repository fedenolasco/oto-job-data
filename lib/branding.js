/**
 * The product's own name, as this build carries it.
 *
 * One resolver, so a rename is a build input rather than an edit in twenty places: the manifest gives
 * the full name, `lib/build.js` (written by the packaging script) gives the short name, the tagline,
 * the version and the build's commit. The fallback keeps a dev checkout readable when neither exists.
 */
(function (root) {
  'use strict';

  function manifest() {
    try {
      return (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest)
        ? chrome.runtime.getManifest()
        : null;
    } catch (e) {
      return null;
    }
  }

  const m = manifest();
  const b = root.JMBuild || {};

  /** "JobMatch AI – Smart Resume & Job Analyzer" → "JobMatch AI". */
  function firstSegment(value) {
    return String(value || '').split(/\s+[–—-]\s+/)[0].trim();
  }

  const name = String(b.name || '').trim()
    || firstSegment(m && (m.short_name || m.name))
    || firstSegment(m && m.name)
    || 'JobMatch AI';

  const tagline = String(b.tagline || '').trim();
  const version = String(b.version || (m && m.version) || '').trim();
  const build = String(b.build || '').trim();

  root.JMBrand = {
    name,
    tagline,
    version,
    build,
    /** "v1.1.0 · 3edf935" — what a screenshot should carry so a build can be identified from it. */
    stamp() {
      const parts = [];
      if (version) parts.push(`v${version}`);
      if (build) parts.push(build);
      return parts.join(' · ');
    },
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
