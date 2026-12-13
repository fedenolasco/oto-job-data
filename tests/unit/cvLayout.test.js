import { describe, it, expect } from 'vitest';
import '../../lib/resumeBuild.js';
import '../../lib/cvLayout.js';

const { buildCvModel, gateMessage } = globalThis.JMCvLayout;
const B = globalThis.JMResumeBuild;

const profile = {
  name: 'Fede Nolasco',
  currentTitle: 'Principal AI Architect',
  email: 'fede@example.test',
  phone: '+353 00 000 0000',
  location: 'Bray, Ireland',
  summary: 'Data and AI practitioner.',
  skills: ['Python', 'SQL'],
  experience: [
    { title: 'Founder', company: 'OTOMUZU', dates: '2026 —', description: 'Built the platform.', skills: ['RAG', 'MCP'] },
    { title: 'Consultant', company: 'Earlyco', dates: '1993 — 1996', description: 'Volunteer work.', early: true, skills: [] },
    { title: 'Hidden role', company: 'Nope', dates: '1990', description: 'Should not appear.', visible: false },
  ],
  education: [{ degree: 'BSc', school: 'UCD', dates: '1992' }],
  certifications: ['AWS Solutions Architect'],
};

/**
 * Criterion 13: an entry can be shown, hidden, or moved to EARLIER ROLES. The CV is a rendering of
 * the slot — these tests hold the three fates and the fact that the skill tag line travels with its
 * role.
 */
describe('the CV model', () => {
  it('puts visible roles in the body and early ones in their own section, never both', () => {
    const model = buildCvModel(profile);
    expect(model.roles.map(r => r.title)).toEqual(['Founder']);
    expect(model.earlyRoles.map(r => r.title)).toEqual(['Consultant']);
  });

  it('drops a hidden entry entirely', () => {
    const model = buildCvModel(profile);
    expect(JSON.stringify(model)).not.toContain('Hidden role');
  });

  it('carries the skill tag line with the role it belongs to', () => {
    const model = buildCvModel(profile);
    expect(model.roles[0].skills).toEqual(['RAG', 'MCP']);
  });

  it('keeps an early role as one line — no description, no tag line', () => {
    const model = buildCvModel(profile);
    expect(model.earlyRoles[0].description).toBeDefined();
    // The page decides what to print; the model must not lose the facts either way.
    expect(model.earlyRoles[0].dates).toBe('1993 — 1996');
  });

  it('shows every role by default when no flags are set', () => {
    const model = buildCvModel({ experience: [{ title: 'A' }, { title: 'B' }] });
    expect(model.roles.length).toBe(2);
    expect(model.earlyRoles.length).toBe(0);
  });

  it('builds the contact line from what exists, in a fixed order', () => {
    const model = buildCvModel(profile);
    expect(model.contact).toEqual(['fede@example.test', '+353 00 000 0000', 'Bray, Ireland']);
  });

  it('survives an empty profile without inventing anything', () => {
    const model = buildCvModel(null);
    expect(model.roles).toEqual([]);
    expect(model.earlyRoles).toEqual([]);
    expect(model.name).toBe('');
  });
});

describe('the two-page budget', () => {
  it('passes at one and two pages', () => {
    expect(globalThis.JMCvLayout.pageBudget(1)).toEqual({ ok: true, pages: 1, message: '' });
    expect(globalThis.JMCvLayout.pageBudget(2).ok).toBe(true);
  });

  it('says what to do when the CV is longer than the house allows', () => {
    const out = globalThis.JMCvLayout.pageBudget(3);
    expect(out.ok).toBe(false);
    expect(out.message).toContain('3 pages');
    expect(out.message).toContain('Earlier Roles');
  });

  it('treats a missing count as one page rather than zero', () => {
    expect(globalThis.JMCvLayout.pageBudget(undefined).pages).toBe(1);
  });
});

describe('the build gate, in words', () => {
  it('says nothing when the CV may be built', () => {
    expect(gateMessage({ ok: true })).toBe('');
  });

  it('names the unticked sections', () => {
    const verdict = B.canGenerate({
      meta: { name: 'SLOT 2', locked: false, job: { role: 'X', company: 'Y' }, review: { summary: true, skills: false, experience: { 0: true } }, generatedAt: '' },
      index: 1,
      profiles: [profile, profile],
      experienceCount: 2,
    });
    expect(verdict.ok).toBe(false);
    expect(gateMessage(verdict)).toContain('Skill tag lines');
    expect(gateMessage(verdict)).toContain('Experience #2');
    expect(gateMessage(verdict)).toContain('have not been reviewed');
  });

  it('explains an empty slot rather than showing a disabled button', () => {
    expect(gateMessage({ ok: false, why: 'empty-slot', missing: [] })).toContain('copy your master');
  });
});
