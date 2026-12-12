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
