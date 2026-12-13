/**
 * The rules behind a tailored resume: what a slot is, what is locked, what has been
 * reviewed, and when a CV may be built at all.
 *
 * These live here, not inside the panel, because they are the honest part of the feature.
 * A generation button that will build a CV from half-reviewed work is the same defect as
 * advice attached to the wrong job: it looks finished. Every rule below is pure — no DOM,
 * no storage, no model — so each one can be shown to hold before anything is drawn.
 *
 * Shape:
 *
 *   slot meta = {
 *     name: 'Principal AI Architect (Presidio)',
 *     locked: true | false,
 *     job: { role, company, url, analysedAt } | null,
 *     review: { summary: false, skills: false, experience: { '0': true, '1': false } },
 *     generatedAt: '2026-12-12T16:41:00Z' | '',
 *   }
 *
 * Experience entries carry their own tag line and their own fate in the CV:
 *
 *   experience[i] = { …, skills: ['RAG', 'MCP'], visible: true, early: false }
 */
(function (root) {
  'use strict';

  const DEFAULT_SLOT = 0;
  /**
   * How many resume slots exist.
   *
   * Three was a number nobody chose, and the user has outgrown it: *"We shall expand those resume slots
   * to an expandable list of resume slots up till 10 slots."* Ten is the ceiling; the slots beyond the
   * occupied ones stay empty and cost nothing but a labelled button.
   */
  const SLOT_COUNT = 10;

  const clean = value => String(value == null ? '' : value).replace(/\s+/g, ' ').trim();

  /** A job's identity: its URL when it has one, else role+company, else nothing. */
  function jobKey(job) {
    if (!job || typeof job !== 'object') return '';
    const url = String(job.url || '').trim();
    if (url) return `url:${url}`;
    const role = clean(job.role || job.title).toLowerCase();
    const company = clean(job.company).toLowerCase();
    return role && company ? `role:${role}@${company}` : '';
  }

  /** `Role (Company)` — the name a tailored slot takes from the job it was made for. */
  /**
   * What a slot is called on screen. The master is always Master; a tailored slot is called what it
   * is called, or `Resume N` when nobody has named it.
   *
   * One function, one source: the name lives in `slotMeta[i].name`. It used to also live in
   * `slotNames`, and the two drifted — a slot copied by the job analysis had a name in the meta and
   * `Resume 2` on the button, while a slot copied by hand had neither.
   */
  /**
   * @param {object} entry    slotMeta entry
   * @param {number} index    slot index
   * @param {boolean} [occupied] whether the slot holds a resume — an unnamed slot with a resume in it
   *                            is "Unnamed", not "Free": calling it Free would invite a copy to
   *                            overwrite a resume somebody wrote.
   */
  function displayName(entry, index, occupied) {
    if (index === DEFAULT_SLOT) return 'Master';
    const name = clean(entry && entry.name);
    if (name) return `SLOT ${index + 1} \u00b7 ${name}`;
    // The number stays in front once there are ten: two slots can carry the same job name, and a
    // cleared slot must still be findable — "Free" says nothing was written to it, not that it went away.
    return `SLOT ${index + 1} \u00b7 ${occupied ? 'Unnamed' : 'Free'}`;
  }

  /**
   * Carry names from the old `slotNames` array into the meta, once, without overwriting either.
   *
   * The default `Resume N` is not a name: it is the fallback this function's sibling prints when
   * nothing has been named. Folding it in would turn it into a name somebody chose, and the slot
   * would stop saying "unnamed" the moment the migration ran.
   */
  function mergeLegacyNames(meta, names) {
    const list = metasFor(meta, SLOT_COUNT);
    return list.map((entry, index) => {
      if (entry.name || !Array.isArray(names)) return entry;
      const legacy = clean(names[index]);
      if (!legacy) return entry;
      if (legacy.toLowerCase() === `resume ${index + 1}`.toLowerCase()) return entry;
      return { ...entry, name: legacy };
    });
  }

  function label(job) {
    const role = clean(job && job.role);
    const company = clean(job && job.company);
    if (role && company) return `${role} (${company})`;
    return role || company || 'untitled';
  }

  function emptyReview() {
    return { summary: false, skills: false, experience: {} };
  }

  function emptyMeta(name, locked) {
    return { name: name || '', locked: !!locked, job: null, review: emptyReview(), generatedAt: '' };
  }

  /**
   * The default resume is the only one that is locked, and it is locked until the user
   * unlocks it: an AI-facing button that can edit the CV everything else is copied from is
   * how every later tailored version inherits a mistake.
   */
  function defaultMeta() {
    return emptyMeta('Default', true);
  }

  /** A slot's meta, defaulted rather than trusted — old storage has none of these fields. */
  function metaFor(meta, index) {
    const entry = Array.isArray(meta) ? meta[index] : meta;
    if (!entry || typeof entry !== 'object') {
      return index === DEFAULT_SLOT ? defaultMeta() : emptyMeta('', false);
    }
    const review = entry.review && typeof entry.review === 'object' ? entry.review : {};
    return {
      name: clean(entry.name),
      locked: index === DEFAULT_SLOT ? entry.locked !== false : !!entry.locked,
      job: entry.job && typeof entry.job === 'object' ? entry.job : null,
      review: {
        summary: !!review.summary,
        skills: !!review.skills,
        experience: review.experience && typeof review.experience === 'object' ? review.experience : {},
      },
      generatedAt: clean(entry.generatedAt),
    };
  }

  function metasFor(meta, count) {
    const list = [];
    for (let i = 0; i < count; i += 1) list.push(metaFor(meta, i));
    return list;
  }

  function setLocked(meta, index, locked) {
    const next = metasFor(meta, Math.max(index + 1, Array.isArray(meta) ? meta.length : 0));
    next[index] = { ...next[index], locked: !!locked };
    return next;
  }

  /**
   * Copy the default resume into a tailored slot and rename it for this job.
   *
   * The copy is deep — a shallow one shares its experience objects with the default, so
   * tailoring the copy silently rewrites the CV it was copied from, and the damage is only
   * found in an application already sent.
   */
  /** Profiles padded to `count` with `null`, so slot 7 exists even when nobody has written to it. */
  function padSlots(profiles, count) {
    const length = Math.max(Number(count) || 0, DEFAULT_SLOT + 1);
    const list = Array.isArray(profiles) ? profiles.slice(0, length) : [];
    while (list.length < length) list.push(null);
    return list;
  }

  function copyDefaultIntoSlot(profiles, meta, to, job) {
    const slots = padSlots(profiles, SLOT_COUNT);
    if (to === DEFAULT_SLOT || !slots[DEFAULT_SLOT]) {
      return { profiles: slots, meta: metasFor(meta, SLOT_COUNT) };
    }
    slots[to] = JSON.parse(JSON.stringify(slots[DEFAULT_SLOT]));
    const metas = metasFor(meta, SLOT_COUNT);
    metas[to] = {
      name: label(job),
      locked: false,
      job: job && typeof job === 'object' ? { ...job } : null,
      review: emptyReview(), // a fresh copy has been reviewed by nobody
      generatedAt: '',
    };
    return { profiles: slots, meta: metas };
  }

  /**
   * Empty one tailored slot. The master cannot be cleared — it is the resume every copy is made from —
   * and the slot keeps its number: `SLOT 4 · Free` is a place, not a name that came back from the dead.
   */
  function clearSlot(profiles, meta, index) {
    const slots = padSlots(profiles, SLOT_COUNT);
    const metas = metasFor(meta, SLOT_COUNT);
    if (index === DEFAULT_SLOT || index == null || index < 0 || index >= SLOT_COUNT) {
      return { profiles: slots, meta: metas };
    }
    slots[index] = null;
    metas[index] = emptyMeta('', false);
    return { profiles: slots, meta: metas };
  }

  /**
   * What the panel's RESUME row offers — the master, plus at most one tailored resume: the one made
   * for this very job ad.
   *
   * The user: *"the user can see master + 0 or one tailored cv for the job ad showing. If user is not
   * on a job ad then only master shows."* A row of ten slots would invite switching to a resume that
   * belongs to a different advert; the analysis in front of the user is about this one.
   */
  function panelSlots(profiles, meta, job) {
    const slots = padSlots(profiles, SLOT_COUNT);
    const metas = metasFor(meta, SLOT_COUNT);
    const rows = [{ index: DEFAULT_SLOT, label: displayName(metas[DEFAULT_SLOT], DEFAULT_SLOT, !!slots[DEFAULT_SLOT]), occupied: !!slots[DEFAULT_SLOT] }];
    const key = jobKey(job);
    if (!key) return rows;
    for (let i = DEFAULT_SLOT + 1; i < SLOT_COUNT; i += 1) {
      if (slots[i] && jobKey(metas[i].job) === key) {
        rows.push({ index: i, label: displayName(metas[i], i, true), occupied: true });
        break;
      }
    }
    return rows;
  }

  /** The ids a slot's review must cover, in order, for a resume of `experienceCount` entries. */
  function reviewIds(experienceCount) {
    const ids = ['summary', 'skills'];
    for (let i = 0; i < Math.max(0, Number(experienceCount) || 0); i += 1) ids.push(`experience:${i}`);
    return ids;
  }

  function isReviewed(entry, id) {
    const review = entry && entry.review ? entry.review : emptyReview();
    if (id === 'summary') return !!review.summary;
    if (id === 'skills') return !!review.skills;
    const match = /^experience:(\d+)$/.exec(String(id));
    if (!match) return false;
    return !!review.experience[match[1]];
  }

  /** Set one review mark; returns a new meta entry. */
  function setReviewed(entry, id, value) {
    const base = entry && typeof entry === 'object' ? entry : emptyMeta('', false);
    const review = {
      summary: !!base.review?.summary,
      skills: !!base.review?.skills,
      experience: { ...(base.review?.experience || {}) },
    };
    if (id === 'summary') review.summary = !!value;
    else if (id === 'skills') review.skills = !!value;
    else {
      const match = /^experience:(\d+)$/.exec(String(id));
      if (!match) return base;
      if (value) review.experience[match[1]] = true;
      else delete review.experience[match[1]];
    }
    return { ...base, review };
  }

  /**
   * Is this slot ready to build a CV from?
   *
   * The default resume is exempt on purpose: it is locked, no model edits it, and it is what
   * every tailored copy starts from — so it is always buildable. A tailored resume is only
   * buildable when the user has ticked **every** section of it off, because everything the
   * model wrote arrives unchecked and a CV is the artefact a reader will hold to.
   */
  function readiness(entry, experienceCount) {
    const meta = entry && typeof entry === 'object' ? entry : emptyMeta('', false);
    const ids = reviewIds(experienceCount);
    const missing = ids.filter(id => !isReviewed(meta, id));
    return { total: ids.length, missing, ok: missing.length === 0 };
  }

  function canGenerate({ meta, index, profiles, experienceCount }) {
    const entry = metaFor(meta, index);
    const hasProfile = Array.isArray(profiles) ? !!profiles[index] : false;
    if (!hasProfile) return { ok: false, why: 'empty-slot', missing: [] };
    if (index === DEFAULT_SLOT) return { ok: true, why: 'default', missing: [] };
    const state = readiness(entry, experienceCount);
    if (!state.ok) return { ok: false, why: 'unreviewed', missing: state.missing };
    return { ok: true, why: 'reviewed', missing: [] };
  }

  // ── skills ────────────────────────────────────────────────────────────────────────────────

  /** A tag line, normalised: trimmed, no empties, case-insensitive duplicates removed. */
  function skillList(value) {
    const raw = Array.isArray(value) ? value : String(value == null ? '' : value).split(',');
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      const text = clean(item);
      if (!text) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(text);
    }
    return out;
  }

  /** Is this skill in the line? Case and spacing do not decide it. */
  function hasSkill(value, skill) {
    const wanted = clean(skill).toLowerCase();
    if (!wanted) return false;
    return skillList(value).some(item => item.toLowerCase() === wanted);
  }

  /** Add or remove one skill; returns the new line and whether it changed anything. */
  function toggleSkill(value, skill) {
    const text = clean(skill);
    if (!text) return { skills: skillList(value), changed: false };
    const list = skillList(value);
    if (hasSkill(list, text)) {
      return { skills: list.filter(item => item.toLowerCase() !== text.toLowerCase()), changed: true };
    }
    list.push(text);
    return { skills: list, changed: true };
  }

  /** The skills an analysis suggests for one experience entry — nothing when it named none. */
  function suggestionsFor(analysis, index) {
    const list = analysis && Array.isArray(analysis.experienceSkills) ? analysis.experienceSkills : [];
    const found = list.find(entry => entry && Number(entry.index) === Number(index));
    return skillList(found ? found.skills : []);
  }

  /**
   * The profile with one skill added to, or removed from, one entry's tag line.
   *
   * Returns a new profile rather than editing in place: the caller may be mid-render, and the form is
   * the source of truth for everything except these arrays.
   */
  function withSkill(profile, index, skill, on) {
    const next = { ...(profile || {}) };
    const experience = Array.isArray(next.experience) ? next.experience.slice() : [];
    if (!experience[index]) return next;
    const text = clean(skill);
    if (!text) return next;
    const current = skillList(experience[index].skills);
    const has = current.some(item => item.toLowerCase() === text.toLowerCase());
    const wanted = on === undefined ? !has : !!on;
    const skills = wanted ? (has ? current : [...current, text]) : current.filter(item => item.toLowerCase() !== text.toLowerCase());
    experience[index] = { ...experience[index], skills };
    next.experience = experience;
    return next;
  }

  /**
   * The list of skills the user has removed, after adding or removing one.
   *
   * A removal is remembered so re-analysis stops proposing it. Re-adding it forgets the objection —
   * the list is a record of current opinion, not of past mistakes.
   */
  function rejectedAfter(list, skill, removed) {
    const current = skillList(list);
    const text = clean(skill);
    if (!text) return current;
    const without = current.filter(item => item.toLowerCase() !== text.toLowerCase());
    return removed ? [...without, text] : without;
  }

  /**
   * What a tailored slot's tag line becomes after the analysis.
   *
   * Matching skills are the candidate's own — they are already true and are offered ticked.
   * Missing skills are, by definition, skills the resume does not show: they are offered
   * **unset**, and only a tick by the user puts one on the line. That single asymmetry is the
   * difference between a tailored CV and a fabricated one.
   */
  function mergeSkillLine(current, { matching = [], missing = [], accepted = [] } = {}) {
    let line = skillList(current);
    const added = [];
    for (const skill of skillList(matching)) {
      if (hasSkill(line, skill)) continue;
      line = [...line, skill];
      added.push(skill);
    }
    for (const skill of skillList(accepted)) {
      // The user's own assertion: a missing skill they ticked is added, once, and never inferred.
      if (hasSkill(line, skill) || !hasSkill(missing, skill)) continue;
      line = [...line, skill];
      added.push(skill);
    }
    return { skills: line, added };
  }

  root.JMResumeBuild = {
    DEFAULT_SLOT,
    label,
    displayName,
    mergeLegacyNames,
    jobKey,
    defaultMeta,
    metaFor,
    metasFor,
    setLocked,
    copyDefaultIntoSlot,
    clearSlot,
    panelSlots,
    padSlots,
    SLOT_COUNT,
    reviewIds,
    isReviewed,
    setReviewed,
    readiness,
    canGenerate,
    skillList,
    suggestionsFor,
    withSkill,
    rejectedAfter,
    hasSkill,
    toggleSkill,
    mergeSkillLine,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
