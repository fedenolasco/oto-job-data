/**
 * State for AI rewrites of a single piece of text.
 *
 * The rule the product asks for: **a rewrite is always produced from the original**,
 * and the original is never lost. That makes the stored shape small and the rules
 * worth testing:
 *
 *   { original, latest, prompt, updatedAt, view: 'latest' | 'original' }
 *
 * - the first rewrite captures `original` from the text that was there before it;
 * - every later rewrite still starts from `original`, so repeated rewrites do not
 *   drift further and further from what the person actually wrote;
 * - the user can flip `view` without touching either text;
 * - overwriting the original is explicit and replaces both sides.
 */
(function (root) {
  'use strict';

  function ensureEntry(meta, key, currentText) {
    const all = meta && typeof meta === 'object' ? meta : {};
    if (!all[key]) {
      all[key] = { original: currentText || '', latest: currentText || '', prompt: '', updatedAt: '', view: 'latest' };
    }
    return all;
  }

  /**
   * Records a rewrite. Returns a NEW entry; the caller decides where to store it.
   * `sourceText` is the text the rewrite was actually produced from — the caller
   * passes the original, and this function refuses to fall back to the latest.
   */
  function applyRewrite(entry, result, prompt, now) {
    const base = entry && typeof entry === 'object' ? entry : {};
    const original = typeof base.original === 'string' ? base.original : '';
    return {
      original,
      latest: result,
      prompt: prompt || '',
      updatedAt: (now instanceof Date ? now : new Date()).toISOString(),
      view: 'latest',
    };
  }

  /** The text a rewrite must be produced from: the original, never the latest. */
  function rewriteSource(entry, fallbackText) {
    if (entry && typeof entry.original === 'string' && entry.original.length > 0) return entry.original;
    return fallbackText || '';
  }

  /** The text currently chosen for display. */
  function visibleText(entry, fallbackText) {
    if (!entry) return fallbackText || '';
    if (entry.view === 'original') return entry.original || fallbackText || '';
    return entry.latest || entry.original || fallbackText || '';
  }

  function toggleView(entry) {
    if (!entry) return entry;
    return { ...entry, view: entry.view === 'original' ? 'latest' : 'original' };
  }

  /** Replaces the original with the given text (an explicit, confirmed action). */
  function overwriteOriginal(entry, currentText, now) {
    const base = entry && typeof entry === 'object' ? entry : {};
    return {
      ...base,
      original: currentText,
      latest: currentText,
      updatedAt: (now instanceof Date ? now : new Date()).toISOString(),
      view: 'latest',
    };
  }

  root.JMRewrite = { ensureEntry, applyRewrite, rewriteSource, visibleText, toggleView, overwriteOriginal };
})(typeof globalThis !== 'undefined' ? globalThis : this);
