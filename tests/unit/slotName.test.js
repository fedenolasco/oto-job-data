import { describe, it, expect } from 'vitest';
import '../../lib/resumeBuild.js';

const B = globalThis.JMResumeBuild;

/**
 * A slot's name had two homes: `slotNames[i]` (drawn on the button) and `slotMeta[i].name` (written
 * by the job analysis). They drifted in exactly the way two copies of a fact do — a slot copied by
 * the analysis was named in the meta and showed "Resume 2" on its button, and a slot copied by hand
 * had neither. These tests fix the one rule: the meta carries the name, the display reads it, and
 * the legacy array is folded in once without overwriting anything.
 */
describe('what a slot is called', () => {
  it('calls the master Master, whatever is stored', () => {
    expect(B.displayName({ name: 'Something else' }, 0)).toBe('Master');
    expect(B.displayName(null, 0)).toBe('Master');
  });

  it('uses the stored name for a tailored slot, behind its slot number', () => {
    // The number is part of the name now that there are ten slots: two slots can carry the same job
    // name, and a cleared one must stay findable.
    expect(B.displayName({ name: 'Principal AI Architect (Presidio)' }, 1)).toBe('SLOT 2 · Principal AI Architect (Presidio)');
  });

  it('calls an unnamed slot Free — not "Resume N" — and trims whitespace', () => {
    expect(B.displayName({ name: '   ' }, 2)).toBe('SLOT 3 · Free');
    expect(B.displayName(null, 1)).toBe('SLOT 2 · Free');
    expect(B.displayName({ name: '  Head of Data (Orsted)  ' }, 1)).toBe('SLOT 2 · Head of Data (Orsted)');
  });

  it('folds a legacy slotNames entry in when the meta has no name', () => {
    const merged = B.mergeLegacyNames([], ['Master', 'Old Name', '']);
    expect(merged[1].name).toBe('Old Name');
    expect(merged[2].name).toBe('');
  });

  it('never overwrites a name already in the meta', () => {
    const meta = [{ name: 'Master', locked: true, job: null, review: {} }, { name: 'From the job', locked: false, job: null, review: {} }];
    const merged = B.mergeLegacyNames(meta, ['Master', 'From the old array', 'Resume 3']);
    expect(merged[1].name).toBe('From the job');
  });

  it('does not turn the default "Resume N" into a name somebody chose', () => {
    const merged = B.mergeLegacyNames([], ['Resume 1', 'Resume 2', 'Resume 3']);
    expect(merged[1].name).toBe('');
    expect(merged[2].name).toBe('');
    expect(B.displayName(merged[1], 1)).toBe('SLOT 2 · Free');
  });

  it('ignores a legacy name that is only whitespace', () => {
    const merged = B.mergeLegacyNames([], ['Master', '   ', '']);
    expect(merged[1].name).toBe('');
  });
});

describe('the name a job gives a slot', () => {
  it('reads Role (Company)', () => {
    expect(B.label({ role: 'Principal AI Architect', company: 'Presidio' })).toBe('Principal AI Architect (Presidio)');
  });

  it('uses whichever half exists, and says untitled when neither does', () => {
    expect(B.label({ role: 'Head of Data' })).toBe('Head of Data');
    expect(B.label({ company: 'Orsted' })).toBe('Orsted');
    expect(B.label({})).toBe('untitled');
    expect(B.label(null)).toBe('untitled');
  });
});
