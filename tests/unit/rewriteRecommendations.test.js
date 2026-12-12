/**
 * The rewrite advice an analysis carries, and the rules that keep it honest.
 *
 * `normaliseRewriteRecommendations` runs in the worker before the analysis reaches any page, so these
 * are the cases the profile page never has to defend against: a bare string, advice too short to act
 * on, a target nobody offers, an `about` that names no experience.
 */
import { describe, it, expect } from 'vitest';
import { normaliseRewriteRecommendations, buildJobAnalysisPrompt } from '../../aiService.js';

describe('normaliseRewriteRecommendations', () => {
  it('keeps a section-targeted recommendation with the job it concerns', () => {
    const out = normaliseRewriteRecommendations([
      { target: 'summary', about: '', advice: 'Lead with the platform migration you ran, in the advert\'s own words.' },
      { target: 'experience', about: 'Zoetis Inc.', advice: 'Name the modelling stack you owned there.' },
    ]);
    expect(out).toEqual([
      { target: 'summary', about: '', advice: 'Lead with the platform migration you ran, in the advert\'s own words.' },
      { target: 'experience', about: 'Zoetis Inc.', advice: 'Name the modelling stack you owned there.' },
    ]);
  });

  it('accepts a bare string as whole-CV advice rather than dropping it', () => {
    const out = normaliseRewriteRecommendations(['Quantify the outcome of the data-platform programme.']);
    expect(out).toEqual([{ target: 'cv', about: '', advice: 'Quantify the outcome of the data-platform programme.' }]);
  });

  it('drops advice with nothing in it to act on', () => {
    expect(normaliseRewriteRecommendations([{ target: 'summary', advice: 'be better' }])).toEqual([]);
    expect(normaliseRewriteRecommendations([{ target: 'summary', advice: '   ' }])).toEqual([]);
    expect(normaliseRewriteRecommendations([null, 7, {}])).toEqual([]);
  });

  it('refuses a target that is not one of the three, and keeps the advice', () => {
    const out = normaliseRewriteRecommendations([{ target: 'skills', advice: 'Mention Azure Synapse explicitly.' }]);
    expect(out[0].target).toBe('cv');
  });

  it('clears `about` when the advice is not about one experience', () => {
    const out = normaliseRewriteRecommendations([{ target: 'summary', about: 'Zoetis Inc.', advice: 'Open with the RAG work.' }]);
    expect(out[0].about).toBe('');
  });

  it('caps the list so advice cannot bury the form', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ target: 'cv', advice: `Recommendation number ${i} for this posting.` }));
    expect(normaliseRewriteRecommendations(many)).toHaveLength(6);
  });

  it('is empty, not a crash, when the model returned nothing', () => {
    expect(normaliseRewriteRecommendations(undefined)).toEqual([]);
    expect(normaliseRewriteRecommendations(null)).toEqual([]);
    expect(normaliseRewriteRecommendations({ nope: true })).toEqual([]);
  });
});

describe('the analysis prompt asks for section-targeted advice', () => {
  const prompt = buildJobAnalysisPrompt('resume text', 'job text', 'Principal AI Architect', 'Presidio')[0].content;

  it('names the three targets and the rule that advice is about the candidate\'s own text', () => {
    expect(prompt).toContain('rewriteRecommendations');
    expect(prompt).toContain('"target": "summary"');
    expect(prompt).toContain('"target": "experience"');
    expect(prompt).toContain("advice about the CANDIDATE'S OWN TEXT");
  });

  it('forbids inventing an employer, a tool or a number', () => {
    expect(prompt).toContain('never invent an employer, a tool or a number');
  });
});


describe('per-entry recommendations', () => {
  const normalise = value => normaliseRewriteRecommendations(value);

  it('keeps the index, the gap and the evidence the advice is built on', () => {
    const [item] = normalise([{
      target: 'experience',
      experience_index: 2,
      evidence: 'built retrieval and agent systems',
      gap: 'the posting asks for cloud vs on-premise trade-offs',
      advice: 'Add a bullet naming the trade-offs you weighed, with the cost and latency you saw.',
    }]);
    expect(item.index).toBe(2);
    expect(item.gap).toContain('trade-offs');
    expect(item.evidence).toContain('retrieval');
  });

  it('keeps the first recommendation for an entry and drops the rest', () => {
    const items = normalise([
      { target: 'experience', experience_index: 1, advice: 'First specific sentence about entry one.' },
      { target: 'experience', experience_index: 1, advice: 'Second way of saying the same edit.' },
      { target: 'experience', experience_index: 2, advice: 'A sentence about a different entry.' },
    ]);
    expect(items.filter(item => item.index === 1)).toHaveLength(1);
    expect(items[0].advice).toContain('First specific');
  });

  it('a nonsense index is ignored rather than trusted', () => {
    for (const bad of ['1', 1.5, -1, null]) {
      const [item] = normalise([{ target: 'experience', experience_index: bad, about: 'Zoetis Inc.', advice: 'Say what the platform served.' }]);
      // absent, not null: the page reads "no index" as "match by exact name", and a null would be a claim
      expect(item.index, `experience_index ${bad} must not become an index`).toBeUndefined();
      expect(item.about).toBe('Zoetis Inc.');
    }
  });

  it('the prompt lists the entries by index and forbids inventing facts', () => {
    const resume = {
      experience: [
        { title: 'Founder', company: 'OTOMUZO', dates: 'May 2026 - Present' },
        { title: 'Lead, Data and Platform Architecture', company: 'Zoetis Inc.', dates: 'Aug 2021 - Apr 2026' },
      ],
    };
    const prompt = buildJobAnalysisPrompt(resume, 'A job description.', 'Principal AI Architect', 'Presidio');
    const text = prompt.map(m => m.content).join('\n');
    expect(text).toContain('[0] Founder — OTOMUZO — May 2026 - Present');
    expect(text).toContain('[1] Lead, Data and Platform Architecture — Zoetis Inc. — Aug 2021 - Apr 2026');
    expect(text).toContain('experience_index');
    expect(text).toContain('ONE recommendation per experience entry');
    expect(text).toMatch(/never invent an employer/i);
    expect(text).toContain('gap');
    expect(text).toContain('evidence');
  });
});
