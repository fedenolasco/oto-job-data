import { describe, it, expect } from 'vitest';
import '../../lib/resumeBuild.js';

const B = globalThis.JMResumeBuild;

const master = { name: 'Fede Nolasco', currentTitle: 'Principal AI Architect', experience: [{ title: 'Founder' }] };
const tailored = (role) => ({ name: 'Fede Nolasco', currentTitle: role, experience: [{ title: role }] });

/**
 * The user asked for ten slots, a way to clear one, and a name that survives clearing:
 *
 *   *"Consider that since slots get expanded up till 10 then overwrite applies, to avoid confusion
 *   start each slot with SLOT # (job role, employer) or SLOT # Generic name when not taken. The second
 *   is especially true when user clears a slot."*
 *
 * So these tests hold three rules: the number is part of the name, `Free` is what an empty slot is
 * called, and clearing returns a slot to `Free` without forgetting which number it is.
 */
describe('ten slots', () => {
  it('pads profiles and meta to ten', () => {
    expect(B.padSlots([master], 10).length).toBe(10);
    expect(B.padSlots([master], 10)[9]).toBe(null);
    expect(B.metasFor([], 10).length).toBe(10);
    expect(B.SLOT_COUNT).toBe(10);
  });
});

describe('what a slot is called with ten of them', () => {
  it('keeps the master as Master', () => {
    expect(B.displayName({ name: 'anything' }, 0)).toBe('Master');
  });

  it('puts the slot number in front of the job name', () => {
    expect(B.displayName({ name: 'Principal AI Architect (Presidio)' }, 1)).toBe('SLOT 2 · Principal AI Architect (Presidio)');
    expect(B.displayName({ name: 'Head of Data (Orsted)' }, 9)).toBe('SLOT 10 · Head of Data (Orsted)');
  });

  it('calls an unnamed slot with a resume in it Unnamed, not Free', () => {
    // A slot with a resume and no name is somebody's work: calling it Free would invite a copy to
    // overwrite it.
    expect(B.displayName({ name: '' }, 4, true)).toBe('SLOT 5 · Unnamed');
    expect(B.displayName({ name: '' }, 4, false)).toBe('SLOT 5 · Free');
  });

  it('calls a slot nobody has written to Free, and still numbers it', () => {
    expect(B.displayName({ name: '' }, 2)).toBe('SLOT 3 · Free');
    expect(B.displayName(null, 7)).toBe('SLOT 8 · Free');
  });
});

describe('clearing a slot', () => {
  const profiles = [master, tailored('One'), tailored('Two')];
  const meta = [
    { name: 'Master', locked: true, job: null, review: { summary: false, skills: false, experience: {} }, generatedAt: '' },
    { name: 'Principal AI Architect (Presidio)', locked: false, job: { role: 'Principal', company: 'Presidio' }, review: { summary: true, skills: true, experience: { 0: true } }, generatedAt: '2026-12-13' },
    { name: 'Head of Data (Orsted)', locked: false, job: { role: 'Head of Data', company: 'Orsted' }, review: { summary: false, skills: false, experience: {} }, generatedAt: '' },
  ];

  it('empties the profile, the job and the review', () => {
    const out = B.clearSlot(profiles, meta, 1);
    expect(out.profiles[1]).toBe(null);
    expect(out.meta[1].job).toBe(null);
    expect(out.meta[1].name).toBe('');
    expect(B.isReviewed(out.meta[1], 'summary')).toBe(false);
    expect(B.displayName(out.meta[1], 1)).toBe('SLOT 2 · Free');
  });

  it('leaves the other slots exactly as they were', () => {
    const out = B.clearSlot(profiles, meta, 1);
    expect(out.profiles[0]).toEqual(master);
    expect(out.profiles[2]).toEqual(tailored('Two'));
    expect(out.meta[2].name).toBe('Head of Data (Orsted)');
    expect(out.meta[2].job.company).toBe('Orsted');
  });

  it('refuses to clear the master', () => {
    const out = B.clearSlot(profiles, meta, 0);
    expect(out.profiles[0]).toEqual(master);
    expect(B.displayName(out.meta[0], 0)).toBe('Master');
  });

  it('refuses an index that is not a slot', () => {
    const out = B.clearSlot(profiles, meta, 42);
    expect(out.profiles[1]).toEqual(tailored('One'));
    expect(out.profiles.length).toBe(10);
  });
});

describe('what the panel RESUME row offers', () => {
  it('shows the master, every occupied slot, and one free destination', () => {
    const rows = B.panelSlots([master, tailored('One'), null, tailored('Three')], []);
    expect(rows.map(r => r.index)).toEqual([0, 1, 3, 2]);
    expect(rows[0].label).toBe('Master');
    // Slot 2 holds a resume but has no name: Unnamed, never Free.
    expect(rows[1].label).toBe('SLOT 2 · Unnamed');
    expect(rows[3].occupied).toBe(false);
  });

  it('offers the first free slot that is not already listed', () => {
    const rows = B.panelSlots([master, null, null], []);
    expect(rows.map(r => r.index)).toEqual([0, 1]);
    expect(rows[1].occupied).toBe(false);
  });

  it('does not invent a free slot when all ten are taken', () => {
    const slots = [master];
    for (let i = 1; i < 10; i += 1) slots.push(tailored(`Role ${i}`));
    const rows = B.panelSlots(slots, []);
    expect(rows.length).toBe(10);
    expect(rows.every(r => r.occupied)).toBe(true);
  });
});
