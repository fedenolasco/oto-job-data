import { describe, it, expect } from 'vitest';
import '../../lib/adviceMatch.js';

const { concerns, forExperience, onePerEntry, norm } = globalThis.JMAdviceMatch;

/**
 * The defect this file exists for: one sentence above five jobs.
 *
 * On a real CV the analyses' `about` said "Lead, Data and Platform Architecture" and the matcher took
 * every word over three characters, so the advice appeared over "AI Product & Data Architecture",
 * "Data Foundations Lead" and anything else sharing "data" or "platform". The reader saw the same
 * instruction five times, which says: put this bullet in every job. That is not what the advice said.
 */
const CV = [
  { title: 'Founder & Principal — AI Product & Data Architecture', company: 'OTOMUZO' },
  { title: 'Lead, Data and Platform Architecture', company: 'Zoetis Inc.' },
  { title: 'Data Foundations Lead', company: 'Department of Justice' },
  { title: 'Senior Data Engineer', company: 'European Commission' },
];

describe('which entry a recommendation belongs to', () => {
  it('uses the analysis\' index when there is one, and only that entry gets it', () => {
    const item = { target: 'experience', index: 1, advice: 'Name the cloud/on-premise trade-off you weighed.' };
    expect(forExperience([item], CV[1], 1)).toHaveLength(1);
    for (const other of [0, 2, 3]) {
      expect(forExperience([item], CV[other], other), `entry ${other} must not inherit it`).toHaveLength(0);
    }
  });

  it('falls back to an exact name — title, company, or "title at company"', () => {
    const byCompany = { target: 'experience', about: 'zoetis inc', advice: 'Say what the platform served.' };
    expect(concerns(byCompany, CV[1], 1)).toBe(true);
    expect(concerns(byCompany, CV[2], 2)).toBe(false);

    const byTitle = { target: 'experience', about: 'Data Foundations Lead', advice: 'Add the access model.' };
    expect(concerns(byTitle, CV[2], 2)).toBe(true);

    const both = { target: 'experience', about: 'Lead, Data and Platform Architecture at Zoetis', advice: 'Quantify the estate.' };
    expect(concerns(both, CV[1], 1)).toBe(true);
  });

  it('never matches on a word in common — the bug that repeated the advice', () => {
    // "data" is in three of the four titles; naming one entry exactly must reach only that entry.
    const item = { target: 'experience', about: 'Lead, Data and Platform Architecture', advice: 'Name the trade-off.' };
    expect(concerns(item, CV[0], 0)).toBe(false);
    expect(concerns(item, CV[2], 2)).toBe(false);
    expect(concerns(item, CV[3], 3)).toBe(false);
  });

  it('an unplaceable recommendation is shown against no entry at all', () => {
    const vague = { target: 'experience', about: 'one of your earlier roles', advice: 'Say more.' };
    for (const [i, exp] of CV.entries()) {
      expect(forExperience([vague], exp, i)).toHaveLength(0);
    }
  });

  it('ignores recommendations aimed elsewhere', () => {
    const summary = { target: 'summary', index: 1, advice: 'Lead with the outcome.' };
    expect(forExperience([summary], CV[1], 1)).toHaveLength(0);
  });

  it('keeps one recommendation per entry', () => {
    const items = [
      { target: 'experience', index: 1, advice: 'First and most specific.' },
      { target: 'experience', index: 1, advice: 'Second way of saying it.' },
      { target: 'experience', about: 'Zoetis Inc.', advice: 'Named the same entry another way.' },
      { target: 'experience', index: 2, advice: 'A different entry.' },
    ];
    const kept = onePerEntry(items);
    expect(kept.filter(item => item.index === 1)).toHaveLength(1);
    expect(kept.map(item => item.advice)).toContain('A different entry.');
  });

  it('normalises names so punctuation cannot break a match', () => {
    expect(norm('Zoetis Inc.')).toBe('zoetis inc');
    expect(norm('Founder & Principal — AI Product & Data Architecture')).toBe('founder principal ai product data architecture');
  });
});
