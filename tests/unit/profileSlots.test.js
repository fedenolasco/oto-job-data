import { describe, it, expect } from 'vitest';
import '../../lib/profileSlots.js';

const { cloneProfile, copyProfileToSlot } = globalThis.JMProfileSlots;

const profile = {
  name: 'Fede',
  email: 'fede@example.com',
  resumeFileName: 'LinkedIn 2026-12-10.pdf',
  skills: ['python', 'sql'],
  experience: [{ company: 'Acme', bullets: ['did a thing'] }],
};

describe('cloneProfile', () => {
  it('produces an equal but independent object', () => {
    const copy = cloneProfile(profile);
    expect(copy).toEqual(profile);
    copy.skills.push('go');
    copy.experience[0].company = 'Other Ltd';
    expect(profile.skills).toEqual(['python', 'sql']);
    expect(profile.experience[0].company).toBe('Acme');
  });

  it('maps an empty slot to null rather than an empty object', () => {
    expect(cloneProfile(null)).toBeNull();
    expect(cloneProfile(undefined)).toBeNull();
  });
});

describe('copyProfileToSlot', () => {
  const slots = [profile, null, null];

  it('copies into the target slot, leaving the source in place', () => {
    const next = copyProfileToSlot(slots, 0, 1);
    expect(next[0]).toEqual(profile);
    expect(next[1]).toEqual(profile);
    expect(next[2]).toBeNull();
  });

  it('editing the copy never touches the original — the whole point', () => {
    const next = copyProfileToSlot(slots, 0, 1);
    next[1].skills.push('rust');
    next[1].experience[0].bullets.push('and another');
    expect(next[0].skills).toEqual(['python', 'sql']);
    expect(next[0].experience[0].bullets).toEqual(['did a thing']);
  });

  it('does not mutate the array it was given', () => {
    copyProfileToSlot(slots, 0, 2);
    expect(slots[2]).toBeNull();
  });

  it('copies into an occupied slot, replacing it', () => {
    const occupied = [profile, { name: 'Old', skills: ['x'] }, null];
    const next = copyProfileToSlot(occupied, 0, 1);
    expect(next[1].name).toBe('Fede');
  });

  it('is a no-op when source and target are the same slot', () => {
    const next = copyProfileToSlot(slots, 0, 0);
    expect(next).toEqual(slots);
    expect(next).not.toBe(slots);
  });

  it('copies an empty slot as empty rather than inventing data', () => {
    expect(copyProfileToSlot([null, profile, null], 0, 2)[2]).toBeNull();
  });
});
