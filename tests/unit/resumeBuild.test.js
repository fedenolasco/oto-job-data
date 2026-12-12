import { describe, it, expect } from 'vitest';
import '../../lib/resumeBuild.js';

const B = globalThis.JMResumeBuild;

const PROFILE = {
  name: 'Fede Nolasco',
  summary: 'AI and data practitioner.',
  experience: [
    { title: 'Founder & Principal', company: 'OTOMUZO', description: 'Built retrieval systems.', skills: ['RAG'] },
    { title: 'Lead, Data and Platform Architecture', company: 'Zoetis Inc.', description: 'Data architecture.', skills: [] },
  ],
};

describe('a slot is named for the job it was made for', () => {
  it('reads as Role (Company)', () => {
    expect(B.label({ role: 'Principal AI Architect', company: 'Presidio' })).toBe('Principal AI Architect (Presidio)');
  });

  it('never produces an empty or doubled name', () => {
    expect(B.label({ role: '  Principal   AI  Architect ', company: '' })).toBe('Principal AI Architect');
    expect(B.label({ role: '', company: 'Presidio' })).toBe('Presidio');
    expect(B.label(null)).toBe('untitled');
  });
});

describe('the default resume is locked until the user unlocks it', () => {
  it('is locked when nothing is stored', () => {
    expect(B.metaFor([], 0).locked).toBe(true);
    expect(B.defaultMeta().locked).toBe(true);
  });

  it('can be unlocked and locked again', () => {
    let meta = [B.defaultMeta(), B.metaFor(null, 1)];
    meta = B.setLocked(meta, 0, false);
    expect(meta[0].locked).toBe(false);
    meta = B.setLocked(meta, 0, true);
    expect(meta[0].locked).toBe(true);
  });

  it('a tailored slot is not locked by default, and cannot inherit the default lock', () => {
    expect(B.metaFor([B.defaultMeta(), {}], 1).locked).toBe(false);
  });

  it('old storage without the field still reads as locked, not as an accident', () => {
    // the second slot in this array has no `locked` key at all
    expect(B.metaFor([{ name: 'Default' }, { name: 'Resume 2' }], 0).locked).toBe(true);
  });
});

describe('copying the default into a tailored slot', () => {
  const profiles = [PROFILE, null, null];
  const meta = [B.defaultMeta(), B.metaFor(null, 1), B.metaFor(null, 2)];

  it('deep-copies, so tailoring the copy cannot edit the default', () => {
    const { profiles: next } = B.copyDefaultIntoSlot(profiles, meta, 1, { role: 'Principal AI Architect', company: 'Presidio' });
    next[1].experience[0].skills.push('MCP tools');
    next[1].experience[0].description = 'Rewritten.';
    expect(PROFILE.experience[0].skills).toEqual(['RAG']);
    expect(PROFILE.experience[0].description).toBe('Built retrieval systems.');
    expect(next[0]).toEqual(PROFILE);
  });

  it('names the slot after the job and clears any earlier review', () => {
    const seeded = [B.defaultMeta(), { ...B.defaultMeta(), locked: false, review: { summary: true, skills: true, experience: { 0: true } }, generatedAt: '2026-01-01T00:00:00Z' }, B.metaFor(null, 2)];
    const { meta: next } = B.copyDefaultIntoSlot(profiles, seeded, 1, { role: 'Principal AI Architect', company: 'Presidio' });
    expect(next[1].name).toBe('Principal AI Architect (Presidio)');
    expect(next[1].review).toEqual({ summary: false, skills: false, experience: {} });
    expect(next[1].generatedAt).toBe('');
    expect(next[1].locked).toBe(false);
  });

  it('refuses to write into the default slot itself', () => {
    const { profiles: next } = B.copyDefaultIntoSlot(profiles, meta, 0, { role: 'X', company: 'Y' });
    expect(next[0]).toBe(PROFILE);
    expect(next[0]).toEqual(PROFILE);
  });
});

describe('review marks decide whether a CV may be built', () => {
  const entry = (review) => ({ name: 'Role (Co)', locked: false, job: null, review, generatedAt: '' });

  it('lists every section that must be reviewed for a resume of n entries', () => {
    expect(B.reviewIds(2)).toEqual(['summary', 'skills', 'experience:0', 'experience:1']);
    expect(B.reviewIds(0)).toEqual(['summary', 'skills']);
  });

  it('a fresh tailored resume is not ready and says exactly what is missing', () => {
    const state = B.readiness(entry({ summary: false, skills: false, experience: {} }), 2);
    expect(state.ok).toBe(false);
    expect(state.missing).toEqual(['summary', 'skills', 'experience:0', 'experience:1']);
  });

  it('one unticked entry keeps the whole thing unbuildable', () => {
    const state = B.readiness(entry({ summary: true, skills: true, experience: { 0: true } }), 2);
    expect(state.ok).toBe(false);
    expect(state.missing).toEqual(['experience:1']);
  });

  it('setting and clearing a mark never mutates the entry it was given', () => {
    const before = entry({ summary: false, skills: false, experience: {} });
    const after = B.setReviewed(before, 'experience:1', true);
    expect(B.isReviewed(after, 'experience:1')).toBe(true);
    expect(B.isReviewed(before, 'experience:1')).toBe(false);
    const cleared = B.setReviewed(after, 'experience:1', false);
    expect(B.isReviewed(cleared, 'experience:1')).toBe(false);
  });

  it('the default resume is buildable while locked — no model edits it, nothing to review', () => {
    const profiles = [PROFILE, null, null];
    const meta = [B.defaultMeta(), B.metaFor(null, 1), B.metaFor(null, 2)];
    expect(B.canGenerate({ meta, index: 0, profiles, experienceCount: 2 })).toEqual({ ok: true, why: 'default', missing: [] });
  });

  it('a tailored resume is buildable only when every section is ticked', () => {
    const profiles = [PROFILE, PROFILE, null];
    const reviewed = { summary: true, skills: true, experience: { 0: true, 1: true } };
    const ready = [{ ...B.defaultMeta() }, { name: 'Role (Co)', locked: false, job: {}, review: reviewed, generatedAt: '' }, B.metaFor(null, 2)];
    expect(B.canGenerate({ meta: ready, index: 1, profiles, experienceCount: 2 }).ok).toBe(true);

    const half = [ready[0], { ...ready[1], review: { ...reviewed, skills: false } }, ready[2]];
    const verdict = B.canGenerate({ meta: half, index: 1, profiles, experienceCount: 2 });
    expect(verdict.ok).toBe(false);
    expect(verdict.why).toBe('unreviewed');
    expect(verdict.missing).toEqual(['skills']);
  });

  it('an empty slot cannot be built even if it somehow carries review marks', () => {
    const profiles = [PROFILE, null, null];
    const meta = [{ ...B.defaultMeta() }, { name: 'Role (Co)', locked: false, review: { summary: true, skills: true, experience: {} }, generatedAt: '' }, B.metaFor(null, 2)];
    expect(B.canGenerate({ meta, index: 1, profiles, experienceCount: 0 })).toEqual({ ok: false, why: 'empty-slot', missing: [] });
  });
});

describe('the skill tag line', () => {
  it('normalises, de-duplicates and keeps the order', () => {
    expect(B.skillList([' RAG ', 'rag', 'MCP', '', null])).toEqual(['RAG', 'MCP']);
    expect(B.skillList('RAG, MCP , RAG')).toEqual(['RAG', 'MCP']);
  });

  it('adds and removes without caring about case', () => {
    expect(B.toggleSkill(['RAG'], 'mcp')).toEqual({ skills: ['RAG', 'mcp'], changed: true });
    expect(B.toggleSkill(['RAG', 'MCP'], 'rag')).toEqual({ skills: ['MCP'], changed: true });
    expect(B.toggleSkill(['RAG'], '   ')).toEqual({ skills: ['RAG'], changed: false });
  });

  it('matching skills come in; a missing skill enters only when the user ticks it', () => {
    const merged = B.mergeSkillLine(['Python'], {
      matching: ['RAG', 'MCP tools'],
      missing: ['AWS ecosystem', 'Docker'],
      accepted: [], // nothing ticked yet
    });
    expect(merged.skills).toEqual(['Python', 'RAG', 'MCP tools']);
    expect(merged.skills).not.toContain('AWS ecosystem');
  });

  it('a missing skill is never added from anywhere but the user\'s tick', () => {
    // a skill absent from `missing` cannot be asserted through `accepted` — the analysis decides the set
    const merged = B.mergeSkillLine([], { missing: ['Docker'], accepted: ['Kubernetes'] });
    expect(merged.skills).toEqual([]);
    const ticked = B.mergeSkillLine([], { missing: ['Docker'], accepted: ['Docker'] });
    expect(ticked.skills).toEqual(['Docker']);
  });

  it('adding the same skill twice does not duplicate it', () => {
    const merged = B.mergeSkillLine(['rag'], { matching: ['RAG'], accepted: [] });
    expect(merged.skills).toEqual(['rag']);
    expect(merged.added).toEqual([]);
  });
});
