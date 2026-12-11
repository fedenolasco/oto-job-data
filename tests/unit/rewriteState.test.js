import { describe, it, expect } from 'vitest';
import '../../lib/rewriteState.js';

const { ensureEntry, applyRewrite, rewriteSource, visibleText, toggleView, overwriteOriginal } = globalThis.JMRewrite;

const NOW = new Date('2026-12-11T13:00:00Z');

describe('rewrite state', () => {
  it('captures the original the first time', () => {
    const entry = applyRewrite({ original: 'I build data platforms.' }, 'I build data platforms that ship.', 'shorter', NOW);
    expect(entry.original).toBe('I build data platforms.');
    expect(entry.latest).toBe('I build data platforms that ship.');
    expect(entry.prompt).toBe('shorter');
    expect(entry.view).toBe('latest');
  });

  it('always rewrites from the ORIGINAL, never from the previous rewrite', () => {
    const first = applyRewrite({ original: 'Original text.' }, 'First rewrite.', 'v1', NOW);
    // The UI passes the source it used; the helper must keep the original untouched.
    expect(rewriteSource(first, 'ignored fallback')).toBe('Original text.');
    const second = applyRewrite(first, 'Second rewrite.', 'v2', NOW);
    expect(second.original).toBe('Original text.');
    expect(second.latest).toBe('Second rewrite.');
  });

  it('falls back to the current text when no rewrite has happened yet', () => {
    expect(rewriteSource(undefined, 'typed text')).toBe('typed text');
    expect(rewriteSource({ original: '' }, 'typed text')).toBe('typed text');
  });

  it('shows the latest by default and the original when flipped', () => {
    const entry = applyRewrite({ original: 'A' }, 'B', 'x', NOW);
    expect(visibleText(entry, 'fallback')).toBe('B');
    const flipped = toggleView(entry);
    expect(flipped.view).toBe('original');
    expect(visibleText(flipped, 'fallback')).toBe('A');
    expect(toggleView(flipped).view).toBe('latest');
  });

  it('does not mutate the entry when toggling', () => {
    const entry = applyRewrite({ original: 'A' }, 'B', 'x', NOW);
    toggleView(entry);
    expect(entry.view).toBe('latest');
  });

  it('overwrites the original only when asked, and resets the view', () => {
    const entry = applyRewrite({ original: 'A' }, 'B', 'x', NOW);
    const replaced = overwriteOriginal(toggleView(entry), 'B', NOW);
    expect(replaced.original).toBe('B');
    expect(replaced.latest).toBe('B');
    expect(replaced.view).toBe('latest');
  });

  it('creates an empty entry only for a field that has none', () => {
    const meta = {};
    ensureEntry(meta, 'summary', 'typed');
    expect(meta.summary.original).toBe('typed');
    const again = ensureEntry(meta, 'summary', 'something else');
    expect(again.summary.original).toBe('typed');
  });
});
