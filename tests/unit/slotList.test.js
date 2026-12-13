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
  const job = { role: 'Principal AI Architect', company: 'Presidio', url: 'https://jobs.test/1' };
  const metaFor = (name, job_) => ({ name, locked: false, job: job_ || null, review: { summary: false, skills: false, experience: {} }, generatedAt: '' });

  it('offers only the master when the page is not a job advert', () => {
    // The user: "If user is not on a job ad then only master shows."
    const rows = B.panelSlots([master, tailored('One'), null], [], null);
    expect(rows.map(r => r.index)).toEqual([0]);
    expect(rows[0].label).toBe('Master');
  });

  it('offers the master and the one resume tailored for this advert', () => {
    const rows = B.panelSlots(
      [master, tailored('One'), tailored('Two')],
      [metaFor('Master'), metaFor('Principal AI Architect (Presidio)', job), metaFor('Head of Data (Orsted)', { role: 'Head of Data', company: 'Orsted', url: 'https://jobs.test/2' })],
      job,
    );
    expect(rows.map(r => r.index)).toEqual([0, 1]);
    expect(rows[1].label).toBe('SLOT 2 · Principal AI Architect (Presidio)');
  });

  it('offers only the master on a job whose resume has not been made yet', () => {
    const rows = B.panelSlots([master, tailored('Two')], [metaFor('Master'), metaFor('Head of Data (Orsted)', { role: 'Head of Data', company: 'Orsted' })], job);
    expect(rows.map(r => r.index)).toEqual([0]);
  });

  it('matches a job by URL, and falls back to role and company', () => {
    const byUrl = B.panelSlots([master, tailored('One')], [metaFor('Master'), metaFor('Principal', { role: 'Principal AI Architect', company: 'Presidio', url: 'https://jobs.test/1' })], job);
    expect(byUrl.map(r => r.index)).toEqual([0, 1]);
    const byName = B.panelSlots([master, tailored('One')], [metaFor('Master'), metaFor('Principal', { role: 'Principal AI Architect', company: 'Presidio' })], { role: 'Principal AI Architect', company: 'Presidio' });
    expect(byName.map(r => r.index)).toEqual([0, 1]);
  });

  it('never shows a second tailored resume, even when several exist', () => {
    const rows = B.panelSlots(
      [master, tailored('One'), tailored('Two')],
      [metaFor('Master'), metaFor('A', job), metaFor('B', job)],
      job,
    );
    expect(rows.filter(r => r.index > 0).length).toBe(1);
  });
});
