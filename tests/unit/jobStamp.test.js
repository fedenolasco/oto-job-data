import { describe, it, expect } from 'vitest';
import '../../lib/jobStamp.js';

const { formatDate, jobStamp } = globalThis.JMJobStamp;

/**
 * The user asked for the job's identity to travel with the advice: *"Can the rewrite advice available
 * include employer and date posted, so user does not lose sight of which job ad it is?"*
 *
 * The two dates must never be conflated: "posted" belongs to the advert, "analysed" belongs to us, and
 * an advert whose posted date we could not read must not be given today's date under that word.
 */
describe('the stamp on the rewrite advice', () => {
  it('names the role and the employer', () => {
    const out = jobStamp({ title: 'Principal AI Architect', company: 'Presidio' });
    expect(out.primary).toBe('Principal AI Architect — Presidio');
  });

  it('shows posted and analysed as separate facts', () => {
    const out = jobStamp({ title: 'Principal AI Architect', company: 'Presidio', postedAt: '2026-12-03', at: '2026-12-13T11:43:40.000Z' });
    expect(out.secondary).toBe('Posted 3 Dec 2026 · analysed 13 Dec 2026');
  });

  it('never puts a date under "posted" when the advert did not carry one', () => {
    const out = jobStamp({ title: 'X', at: '2026-12-13T11:43:40.000Z' });
    expect(out.secondary).toBe('Analysed 13 Dec 2026');
    expect(out.secondary).not.toMatch(/Posted/);
  });

  it('leaves the secondary line empty when nothing is known rather than inventing a date', () => {
    expect(jobStamp({ title: 'X' }).secondary).toBe('');
    expect(jobStamp(null).secondary).toBe('');
  });

  it('falls back to whichever half of the identity exists, and says so when neither does', () => {
    expect(jobStamp({ title: 'Only a role' }).primary).toBe('Only a role');
    expect(jobStamp({ company: 'Only a company' }).primary).toBe('Only a company');
    expect(jobStamp({}).primary).toBe('the last job you analysed');
  });

  it('formats an ISO timestamp, an epoch number and a Date alike', () => {
    expect(formatDate('2026-12-03T09:15:00Z')).toBe('3 Dec 2026');
    expect(formatDate(Date.UTC(2026, 11, 3, 12))).toBe('3 Dec 2026');
    expect(formatDate(new Date(Date.UTC(2026, 11, 3, 12)))).toBe('3 Dec 2026');
  });

  it('returns nothing for a date it cannot read, instead of a wrong one', () => {
    expect(formatDate('not a date')).toBe('');
    expect(formatDate('')).toBe('');
    expect(formatDate(null)).toBe('');
    expect(formatDate(undefined)).toBe('');
  });
});
