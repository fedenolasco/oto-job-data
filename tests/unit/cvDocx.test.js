import { describe, it, expect } from 'vitest';
import { buildCvDocxParts } from '../../lib/cvDocx.mjs';
import '../../lib/resumeBuild.js';
import '../../lib/cvLayout.js';

const { buildCvModel } = globalThis.JMCvLayout;

const profile = {
  name: 'Fede Nolasco',
  currentTitle: 'Principal AI Architect',
  email: 'fede@example.test',
  location: 'Bray, Ireland',
  summary: 'Twenty years building data platforms.',
  skills: ['Python', 'SQL'],
  experience: [
    { title: 'Founder', company: 'OTOMUZU', dates: '2026 —', description: 'Built the platform.', skills: ['RAG', 'MCP'] },
    { title: 'Analyst', company: 'Earlyco', dates: '1993 — 1996', early: true, skills: [] },
    { title: 'Hidden', company: 'Nope', dates: '1990', visible: false, skills: [] },
  ],
  education: [{ degree: 'BSc', school: 'UCD', dates: '1992' }],
  certifications: ['AWS Solutions Architect'],
};

const parts = buildCvDocxParts(buildCvModel(profile));
const doc = parts['word/document.xml'];

/**
 * Criterion 12/13 in Word: the .docx is the same rendering as the page. These tests hold the page
 * geometry (A4, not Letter), the fact that hidden entries do not travel, the earlier-roles block, the
 * tag line, and the house rule that lime is never text.
 */
describe('the CV .docx', () => {
  it('is an A4 document with 20 mm margins', () => {
    expect(doc).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
    expect(doc).toContain('w:top="1134"');
  });

  it('carries the name, title, contact and every section', () => {
    expect(doc).toContain('Fede Nolasco');
    expect(doc).toContain('Principal AI Architect');
    expect(doc).toContain('fede@example.test');
    for (const label of ['PROFILE', 'EXPERIENCE', 'EARLIER ROLES', 'EDUCATION', 'CERTIFICATIONS', 'SKILLS']) {
      expect(doc).toContain(label);
    }
  });

  it('carries a hidden role nowhere', () => {
    expect(doc).not.toContain('Hidden');
    expect(doc).not.toContain('Nope');
  });

  it('writes an early role as one line with its dates and employer', () => {
    const early = doc.slice(doc.indexOf('EARLIER ROLES'), doc.indexOf('EDUCATION'));
    expect(early).toContain('1993 — 1996');
    expect(early).toContain('Analyst, Earlyco');
    expect(early).not.toContain('Built the platform');
  });

  it('carries the tag line with the role it belongs to', () => {
    expect(doc).toContain('RAG');
    expect(doc).toContain('MCP');
  });

  it('uses lime as a border and never as text colour', () => {
    expect(doc).toContain('w:color="BFDB70"');
    // The only BFDB70 in the document is the paragraph border's colour attribute.
    const limeMentions = doc.match(/BFDB70/g) || [];
    const borderMentions = doc.match(/w:color="BFDB70"/g) || [];
    expect(limeMentions.length).toBe(borderMentions.length);
  });

  it('escapes text rather than letting XML metacharacters through', () => {
    const risky = buildCvDocxParts({ name: 'A & B <C>', roles: [], earlyRoles: [], education: [], certifications: [], skills: [], contact: [] });
    expect(risky['word/document.xml']).toContain('A &amp; B &lt;C&gt;');
    expect(risky['word/document.xml']).not.toContain('<C>');
  });

  it('ships the four parts a Word file needs', () => {
    expect(Object.keys(parts).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/_rels/document.xml.rels',
      'word/document.xml',
    ]);
  });
});
