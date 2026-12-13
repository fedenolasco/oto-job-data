/**
 * Which resume slot a job analysis tailors — and what the user must be asked first.
 *
 * The workflow, in the user's words: *"First you upload or write a master profile (the one that is
 * generic independent from any job ad, then when you run a job analysis, the extension runs the job
 * analysis against the master profile and suggests to make a copy of it to a free resume slot, and as
 * there are no slots free, the user has to confirm to overwrite free slot."*
 *
 * So the master is never a tailoring target: it is the thing every tailored resume is copied FROM,
 * and copying into it would overwrite the candidate's own record with a job-specific edit. That is
 * why `chooseSlot` can only ever return slots 1 and 2, and why the profile page no longer offers
 * "Default" in its copy-target list.
 *
 * The four answers are deliberately exhaustive, so a caller cannot fall through a gap:
 *
 *   no-master  nothing to copy from — the user must build the master first
 *   reuse      a slot already tailors this very job (or the slot being re-analysed)
 *   copy       a free slot exists; copy the master into it and name it after the job
 *   ask        every tailored slot is taken; the user picks which to overwrite
 *
 * The last one is a question, never a default: overwriting a resume someone spent an hour reviewing
 * is exactly the action that must not happen because a slot "happened to be first".
 */
(function (root) {
  'use strict';

  const MASTER_SLOT = 0;

  function norm(value) {
    return String(value == null ? '' : value).toLowerCase().replace(/\s+/g, ' ').trim();
  }

  /** A job's identity. One rule, defined once in `resumeBuild.jobKey`; the fallback is only for a
   *  page that loads this file without the model. */
  function jobKey(job) {
    if (root.JMResumeBuild && typeof root.JMResumeBuild.jobKey === 'function') {
      return root.JMResumeBuild.jobKey(job);
    }
    if (!job || typeof job !== 'object') return '';
    const url = String(job.url || '').trim();
    if (url) return `url:${url}`;
    const role = norm(job.role || job.title);
    const company = norm(job.company);
    return role && company ? `role:${role}@${company}` : '';
  }

  /** A profile with anything in it is a slot somebody may have worked on. */
  function hasContent(profile) {
    if (!profile || typeof profile !== 'object') return false;
    if (norm(profile.name) || norm(profile.currentTitle) || norm(profile.summary)) return true;
    if (Array.isArray(profile.experience) && profile.experience.length) return true;
    if (Array.isArray(profile.skills) && profile.skills.length) return true;
    return false;
  }

  function metaAt(meta, index) {
    const list = Array.isArray(meta) ? meta : [];
    const entry = list[index];
    if (entry && typeof entry === 'object') return entry;
    return { name: '', locked: index === MASTER_SLOT, job: null, review: { summary: false, skills: false, experience: {} }, generatedAt: '' };
  }

  /**
   * @param {object} input
   * @param {Array}  input.slots      profileSlots — the profiles themselves
   * @param {Array}  input.meta       slotMeta — name, lock, job and review per slot
   * @param {object} input.job        { role, company, url } from the page
   * @param {number} input.activeSlot which slot the panel is currently working in
   * @returns {{action: string, index?: number, candidates?: number[], reason: string}}
   */
  function chooseSlot(input) {
    const slots = Array.isArray(input && input.slots) ? input.slots : [];
    const meta = Array.isArray(input && input.meta) ? input.meta : [];
    const job = (input && input.job) || {};
    const activeSlot = Number.isInteger(input && input.activeSlot) ? input.activeSlot : MASTER_SLOT;

    if (!hasContent(slots[MASTER_SLOT])) {
      return { action: 'no-master', reason: 'the master profile is empty' };
    }

    // Re-analysing inside a tailored slot tailors that slot: the user is already where they meant to be.
    if (activeSlot > MASTER_SLOT) {
      return { action: 'reuse', index: activeSlot, reason: 'the slot being re-analysed' };
    }

    // A slot that already carries this job is the resume this analysis belongs to.
    const key = jobKey(job);
    if (key) {
      for (let index = MASTER_SLOT + 1; index < slots.length; index += 1) {
        if (!hasContent(slots[index])) continue;
        if (jobKey(metaAt(meta, index).job) === key) {
          return { action: 'reuse', index, reason: 'a slot already tailors this job' };
        }
      }
    }

    // First free slot wins — free is a fact, not a preference.
    for (let index = MASTER_SLOT + 1; index < slots.length; index += 1) {
      if (!hasContent(slots[index])) return { action: 'copy', index, reason: 'a free slot' };
    }

    const candidates = [];
    for (let index = MASTER_SLOT + 1; index < slots.length; index += 1) {
      if (hasContent(slots[index])) candidates.push(index);
    }
    return { action: 'ask', candidates, reason: 'every tailored slot is taken' };
  }

  /** What to call the slot a job is copied into. */
  function slotNameFor(job) {
    if (root.JMResumeBuild && typeof root.JMResumeBuild.label === 'function') {
      return root.JMResumeBuild.label(job);
    }
    const role = String((job && job.role) || '').trim();
    const company = String((job && job.company) || '').trim();
    if (role && company) return `${role} (${company})`;
    return role || company || 'untitled';
  }

  root.JMSlotFlow = { MASTER_SLOT, chooseSlot, jobKey, hasContent, slotNameFor, norm };
})(typeof globalThis !== 'undefined' ? globalThis : this);
