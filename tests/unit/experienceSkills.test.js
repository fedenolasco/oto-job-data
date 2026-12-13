import { describe, it, expect } from 'vitest';
import '../../lib/resumeBuild.js';
import { normaliseExperienceSkills, buildJobAnalysisPrompt } from '../../aiService.js';

const B = globalThis.JMResumeBuild;

const profile = {
  name: 'Fede',
  experience: [
    { title: 'Founder', company: 'OTOMUZU', skills: ['RAG'] },
    { title: 'Lead', company: 'Zoetis', skills: [] },
  ],
};

/**
 * Criteria 4–7 of the user's list: the analysis proposes matching skills *per experience*, the user
 * ticks and unticks them, a missing skill is only ever added by the user's own act, and a re-analysis
 * is told what was removed.
 */
describe('per-experience skill suggestions', () => {
  it('reads the suggestions for one entry, and nothing for an entry the analysis skipped', () => {
    const analysis = { experienceSkills: [{ index: 0, skills: ['RAG', 'MCP tools'] }] };
    expect(B.suggestionsFor(analysis, 0)).toEqual(['RAG', 'MCP tools']);
    expect(B.suggestionsFor(analysis, 1)).toEqual([]);
    expect(B.suggestionsFor(null, 0)).toEqual([]);
  });

  it('adds and removes a skill without touching the original profile', () => {
    const added = B.withSkill(profile, 1, 'Snowflake', true);
    expect(added.experience[1].skills).toEqual(['Snowflake']);
    expect(profile.experience[1].skills).toEqual([]);
    const removed = B.withSkill(added, 1, 'snowflake', false);
    expect(removed.experience[1].skills).toEqual([]);
  });

  it('toggles when no direction is given, case-insensitively', () => {
    // 'RAG' is already in the line, so asking for 'rag' with no direction removes it…
    const off = B.withSkill(profile, 0, 'rag');
    expect(off.experience[0].skills).toEqual([]);
    // …and asking again puts it back once, spelled as it was typed.
    const on = B.withSkill(off, 0, 'rag');
    expect(on.experience[0].skills).toEqual(['rag']);
  });

  it('refuses an entry that does not exist, and an empty skill', () => {
    expect(B.withSkill(profile, 9, 'X', true).experience.length).toBe(2);
    expect(B.withSkill(profile, 0, '   ', true).experience[0].skills).toEqual(['RAG']);
  });

  it('remembers a removal for the next analysis, and forgets it when re-added', () => {
    let rejected = B.rejectedAfter([], 'Kubernetes', true);
    expect(rejected).toEqual(['Kubernetes']);
    rejected = B.rejectedAfter(rejected, 'Terraform', true);
    expect(rejected).toEqual(['Kubernetes', 'Terraform']);
    rejected = B.rejectedAfter(rejected, 'kubernetes', false);
    expect(rejected).toEqual(['Terraform']);
    expect(B.rejectedAfter(rejected, 'Terraform', false)).toEqual([]);
  });
});

describe('normaliseExperienceSkills', () => {
  it('clamps indices to the entries that exist', () => {
    expect(normaliseExperienceSkills([{ index: 5, skills: ['X'] }], 2)).toEqual([]);
    expect(normaliseExperienceSkills([{ index: 1, skills: ['X'] }], 2)).toEqual([{ index: 1, skills: ['X'] }]);
  });

  it('drops duplicates by case, empty skills and over-long ones', () => {
    const out = normaliseExperienceSkills([{ index: 0, skills: ['RAG', 'rag', '  ', 'x'.repeat(80), 'MCP'] }], 1);
    expect(out).toEqual([{ index: 0, skills: ['RAG', 'MCP'] }]);
  });

  it('caps a tag line at six skills', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((s, i) => `${s}${i}`);
    expect(normaliseExperienceSkills([{ index: 0, skills: many }], 1)[0].skills.length).toBe(6);
  });

  it('drops an entry with nothing to say, and survives a model that returns nonsense', () => {
    expect(normaliseExperienceSkills([{ index: 0, skills: [] }], 1)).toEqual([]);
    expect(normaliseExperienceSkills('nope', 1)).toEqual([]);
    expect(normaliseExperienceSkills([null, 3, { index: 'x', skills: ['y'] }], 1)).toEqual([]);
  });
});

describe('the analysis prompt asks for grounded tag lines', () => {
  const body = buildJobAnalysisPrompt(profile, 'We want RAG and Kubernetes.', 'Principal', 'Presidio', {})
    .map(m => m.content).join('\n');

  it('asks for the per-entry array by name and shape', () => {
    expect(body).toContain('"experienceSkills"');
    expect(body).toContain('"index"');
  });

  it('forbids crediting one entry with another entry\'s skills', () => {
    expect(body).toContain('Never credit one entry with another entry');
  });

  it('names the skills the user removed when there are any', () => {
    const withRejected = buildJobAnalysisPrompt(profile, 'jd', 'T', 'C', { rejectedSkills: ['Kubernetes'] })
      .map(m => m.content).join('\n');
    expect(withRejected).toContain('never propose them again');
    expect(withRejected).toContain('Kubernetes');
  });

  it('says nothing about removals when the list is empty', () => {
    expect(body).not.toContain('never propose them again');
  });
});
