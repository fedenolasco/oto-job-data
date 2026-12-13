/**
 * What goes on the page, and in which section.
 *
 * The CV is a rendering of the slot the user reviewed — never a rewrite. Everything here is
 * filtering and ordering, so it can be proven without a browser:
 *
 *   - an entry with `visible === false` does not appear at all (criterion 13a/13b);
 *   - an entry with `early === true` appears under EARLIER ROLES as one line (13c), never twice;
 *   - a role with no description still appears — a CV that silently drops a job is a worse lie than
 *     a thin one;
 *   - the skill tag line travels with the role it belongs to.
 */
(function (root) {
  'use strict';

  function clean(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function skillsOf(entry) {
    const B = root.JMResumeBuild;
    const raw = entry && entry.skills;
    const list = B && typeof B.skillList === 'function'
      ? B.skillList(raw)
      : (Array.isArray(raw) ? raw : []);
    return list.map(clean).filter(Boolean);
  }

  /** One role as the CV draws it. */
  function roleOf(entry, index) {
    const e = entry || {};
    return {
      index,
      title: clean(e.title) || 'untitled role',
      company: clean(e.company),
      dates: clean(e.dates),
      description: String(e.description == null ? '' : e.description).trim(),
      skills: skillsOf(e),
    };
  }

  /**
   * @param {object} profile the slot's resume
   * @returns {{contact: string[], roles: object[], earlyRoles: object[], education: object[], certifications: string[], summary: string}}
   */
  function buildCvModel(profile) {
    const p = profile || {};
    const contact = [p.email, p.phone, p.location, p.linkedin, p.website]
      .map(clean)
      .filter(Boolean);

    const entries = Array.isArray(p.experience) ? p.experience : [];
    const visible = entries
      .map((entry, index) => ({ entry, index }))
      .filter(({ entry }) => entry && entry.visible !== false)
      .map(({ entry, index }) => ({ role: roleOf(entry, index), early: entry.early === true }));

    const education = (Array.isArray(p.education) ? p.education : []).map(item => ({
      degree: clean(item && (item.degree || item.title || item.qualification)),
      school: clean(item && (item.school || item.institution || item.company)),
      dates: clean(item && (item.dates || item.year)),
    }));

    return {
      name: clean(p.name),
      currentTitle: clean(p.currentTitle),
      summary: String(p.summary == null ? '' : p.summary).trim(),
      contact,
      skills: (Array.isArray(p.skills) ? p.skills : []).map(clean).filter(Boolean),
      roles: visible.filter(item => !item.early).map(item => item.role),
      earlyRoles: visible.filter(item => item.early).map(item => item.role),
      education,
      certifications: (Array.isArray(p.certifications) ? p.certifications : [])
        .map(item => (typeof item === 'string' ? clean(item) : clean(item && (item.name || item.title))))
        .filter(Boolean),
    };
  }

  /**
   * The gate, in the words the page shows.
   *
   * `canGenerate` decides; this only says it. The master is always buildable (nothing edits it), a
   * tailored slot only when every section has been ticked — that is criterion 12, and the page must
   * refuse in a sentence rather than a disabled button with no reason.
   */
  function gateMessage(verdict) {
    if (!verdict || verdict.ok) return '';
    if (verdict.why === 'empty-slot') return 'This slot is empty — copy your master into it first.';
    if (verdict.why === 'not-tailored') return 'This is the master resume: it can be built as it stands.';
    const labels = (verdict.missing || []).map(id => {
      if (id === 'summary') return 'Professional summary';
      if (id === 'skills') return 'Skill tag lines';
      const match = /^experience:(\d+)$/.exec(String(id));
      return match ? `Experience #${Number(match[1]) + 1}` : String(id);
    });
    return `Not ready: ${labels.join(', ')} ${labels.length === 1 ? 'has' : 'have'} not been reviewed for this job.`;
  }

  /**
   * The house CV is two pages. The page counts what it drew and says so when it is longer, because a
   * silent third page is how a CV arrives one page past the brief.
   */
  function pageBudget(count, max) {
    const pages = Math.max(1, Number(count) || 1);
    const limit = Number(max) > 0 ? Number(max) : 2;
    if (pages <= limit) return { ok: true, pages, message: '' };
    return {
      ok: false,
      pages,
      message: `This CV runs to ${pages} pages and the house CV is ${limit}. Hide a role, or move an old one to Earlier Roles.`,
    };
  }

  root.JMCvLayout = { buildCvModel, roleOf, gateMessage, pageBudget, skillsOf, clean };
})(typeof globalThis !== 'undefined' ? globalThis : this);
