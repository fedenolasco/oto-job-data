import { describe, it, expect } from 'vitest';
import '../../lib/geoData.js';
import '../../lib/qaMigration.js';

const { COUNTRIES, IRELAND_COUNTIES, IRELAND } = globalThis.JMGeo;
const { migrate } = globalThis.JMQaMigration;

describe('country list', () => {
  it('includes Ireland — the gap that started this', () => {
    expect(COUNTRIES).toContain('Ireland');
    expect(IRELAND).toBe('Ireland');
  });

  it('is a genuinely complete list, not a shortlist', () => {
    expect(COUNTRIES.length).toBeGreaterThan(190);
    expect(COUNTRIES.length).toBeLessThan(260);
  });

  it('is alphabetical, so a 200-entry dropdown can be scanned', () => {
    const sorted = [...COUNTRIES].sort((a, b) => a.localeCompare(b));
    expect(COUNTRIES).toEqual(sorted);
  });

  it('has no duplicates and no blank entries', () => {
    expect(new Set(COUNTRIES).size).toBe(COUNTRIES.length);
    expect(COUNTRIES.every(c => typeof c === 'string' && c.trim().length > 0)).toBe(true);
  });

  it('keeps the countries the old ten-entry list had', () => {
    for (const c of ['United States', 'Canada', 'United Kingdom', 'India', 'Australia',
      'Germany', 'France', 'Mexico', 'Brazil']) {
      expect(COUNTRIES).toContain(c);
    }
  });
});

describe('Ireland counties', () => {
  it('lists the 32 traditional counties', () => {
    expect(IRELAND_COUNTIES).toHaveLength(32);
    expect(new Set(IRELAND_COUNTIES).size).toBe(32);
  });

  it('contains the ones an Irish address actually uses', () => {
    for (const county of ['Dublin', 'Cork', 'Galway', 'Kerry', 'Limerick']) {
      expect(IRELAND_COUNTIES).toContain(county);
    }
  });
});

describe('Q&A migration', () => {
  const defaults = [
    { question: 'Country', answer: '', type: 'dropdown', options: ['', 'Ireland', 'United States', 'Other'] },
    { question: 'County (Ireland)', answer: '', type: 'dropdown', options: ['', 'Dublin'],
      showWhen: { question: 'Country', equals: ['Ireland'] } },
  ];

  it('replaces a stale option list — the old ten countries must not survive', () => {
    const stored = [{ question: 'Country', answer: 'Ireland', type: 'dropdown', options: ['', 'United States', 'Other'] }];
    const { list, changed } = migrate(stored, defaults, []);
    expect(changed).toBe(true);
    expect(list[0].options).toEqual(defaults[0].options);
  });

  it('preserves the answer while refreshing options', () => {
    const stored = [{ question: 'Country', answer: 'Ireland', type: 'dropdown', options: ['', 'United States'] }];
    const { list } = migrate(stored, defaults, []);
    expect(list[0].answer).toBe('Ireland');
  });

  it('adds a built-in question the saved list predates', () => {
    const stored = [{ question: 'Country', answer: 'Ireland', type: 'dropdown', options: defaults[0].options }];
    const { list } = migrate(stored, defaults, []);
    expect(list.map(q => q.question)).toContain('County (Ireland)');
    expect(list.find(q => q.question === 'County (Ireland)').answer).toBe('');
  });

  it('does not resurrect a built-in the user removed on purpose', () => {
    const stored = [{ question: 'Country', answer: 'Ireland', type: 'dropdown', options: defaults[0].options }];
    const { list } = migrate(stored, defaults, ['County (Ireland)']);
    expect(list.map(q => q.question)).not.toContain('County (Ireland)');
  });

  it('keeps user-custom questions verbatim', () => {
    const stored = [{ question: 'My own question', answer: 'yes', type: 'text' }];
    const { list } = migrate(stored, defaults, []);
    expect(list[list.length - 1]).toEqual({ question: 'My own question', answer: 'yes', type: 'text' });
  });

  it('reports no change when the stored list already matches', () => {
    const stored = [
      { question: 'Country', answer: 'Ireland', type: 'dropdown', options: defaults[0].options },
      { question: 'County (Ireland)', answer: 'Dublin', type: 'dropdown', options: defaults[1].options,
        showWhen: defaults[1].showWhen },
    ];
    const { changed } = migrate(stored, defaults, []);
    expect(changed).toBe(false);
  });
});
