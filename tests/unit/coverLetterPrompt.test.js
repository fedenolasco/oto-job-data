import { describe, it, expect } from 'vitest';
import { buildCoverLetterPrompt } from '../../aiService.js';

/**
 * The user: *"generate a cover letter that considers match experience but also when generating cover
 * letter takes into account missing skills for the validated job resume in contrast to what the job
 * requires."*
 *
 * A cover letter that names a skill the candidate lacks is a lie told to an employer in the
 * candidate's own voice — the worst place for one. So the prompt has to carry both halves, and say
 * plainly which half is the gap.
 */
const profile = {
  name: 'Fede Nolasco',
  summary: 'Data and AI practitioner.',
  experience: [
    { title: 'Founder', company: 'OTOMUZU', skills: ['RAG', 'MCP tools'] },
    { title: 'Lead, Data and Platform Architecture', company: 'Zoetis', skills: ['Snowflake', 'dbt'] },
  ],
};

const analysis = {
  matchingSkills: ['Python', 'RAG', 'Snowflake'],
  missingSkills: ['Kubernetes', 'Terraform'],
};

const body = (messages) => messages.map(m => m.content).join('\n');

describe('the cover letter prompt', () => {
  it('names the skills the advert asks for and the resume does not show', () => {
    const text = body(buildCoverLetterPrompt(profile, 'We need Kubernetes and Terraform.', analysis, { title: 'Principal', company: 'Presidio' }));
    expect(text).toContain('THE ADVERT ALSO ASKS FOR, AND THIS RESUME DOES NOT SHOW:');
    expect(text).toContain('- Kubernetes');
    expect(text).toContain('- Terraform');
  });

  it('forbids claiming a missing skill, in those words', () => {
    const text = body(buildCoverLetterPrompt(profile, 'jd', analysis, {}));
    expect(text).toContain('NEVER claim, imply or list a skill from THE ADVERT ALSO ASKS FOR');
    expect(text).toContain('transferable');
  });

  it('supplies the skill tag lines the user accepted, per role', () => {
    const text = body(buildCoverLetterPrompt(profile, 'jd', analysis, {}));
    expect(text).toContain('Founder at OTOM UZU: RAG, MCP tools'.replace('OTOM UZU', 'OTOMUZU'));
    expect(text).toContain('Lead, Data and Platform Architecture at Zoetis: Snowflake, dbt');
  });

  it('says none identified rather than inventing gaps', () => {
    const text = body(buildCoverLetterPrompt(profile, 'jd', { matchingSkills: ['RAG'], missingSkills: [] }, {}));
    expect(text).toContain('none identified');
  });

  it('still carries the job identity the letter must not misname', () => {
    const text = body(buildCoverLetterPrompt(profile, 'jd', analysis, { title: 'Principal AI Architect', company: 'Presidio' }));
    expect(text).toContain('JOB TITLE: Principal AI Architect');
    expect(text).toContain('COMPANY: Presidio');
  });

  it('refuses a location printed as the company', () => {
    const text = body(buildCoverLetterPrompt(profile, 'jd', analysis, { title: 'X', company: 'Remote' }));
    expect(text).not.toContain('COMPANY: Remote');
  });
});
