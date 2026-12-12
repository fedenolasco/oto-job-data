/**
 * Which rewrite recommendation belongs to which experience entry.
 *
 * The first version matched on shared words: any word over three characters in the
 * model's `about` field that appeared in the entry's "title company". On a real CV
 * that put the same sentence above experience #1, #2 … #5, because "data",
 * "platform", "architecture" and "lead" occur in several titles. The advice was
 * about one entry and the reader saw it on all of them — which reads as advice to
 * repeat the same bullet in every job, the opposite of what it said.
 *
 * The rule now: a recommendation belongs to an entry when it names that entry
 * **exactly**, or when the analysis gives its index. Nothing is ever attached twice,
 * and a recommendation that cannot be placed is not shown against an entry at all —
 * it stays in the floating note, where it is honest about being general.
 *
 * Older analyses carry no index, so they fall back to exact naming and simply stop
 * spreading: a stale cache shows less, never the wrong thing.
 */
(function (root) {
  'use strict';

  /** Lowercase, punctuation to single spaces — "Zoetis Inc." and "zoetis inc" are one string. */
  function norm(value) {
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  /**
   * A company without its corporate suffix: "Zoetis Inc." and "Zoetis" are the same employer, and a
   * suffix must never be the thing that decides whether advice finds its entry.
   */
  function companyCore(value) {
    return norm(value).replace(/\b(inc|ltd|limited|llc|llp|plc|gmbh|ag|sa|sas|bv|nv|oy|ab|as|spa|srl)\b/g, '').replace(/\s+/g, ' ').trim();
  }

  /** The ways a model can name an entry in words: its title, its company, or "title at company". */
  function namesOf(exp) {
    const title = norm(exp && exp.title);
    const company = norm(exp && exp.company);
    const core = companyCore(exp && exp.company);
    const names = new Set([title, company, core].filter(Boolean));
    for (const name of [company, core]) {
      if (!name) continue;
      if (title) names.add(`${title} ${name}`);
      if (title) names.add(`${title} at ${name}`);
    }
    return [...names].filter(Boolean);
  }

  /**
   * Does this recommendation concern entry `index`?
   *
   * Index first: it is the model's own statement of which entry it means, and it cannot be
   * ambiguous. Words second, and then only on an exact name — never on a word in common.
   */
  function concerns(item, exp, index) {
    if (!item || item.target !== 'experience') return false;
    if (Number.isInteger(item.index)) return item.index === index;
    const about = norm(item.about);
    if (!about) return false;
    return namesOf(exp).includes(about);
  }

  /** Every recommendation for this entry, in the order the analysis gave them. */
  function forExperience(items, exp, index) {
    const list = Array.isArray(items) ? items : [];
    return list.filter(item => concerns(item, exp, index));
  }

  /** Keeps one recommendation per entry: an entry is edited by one sentence, not three. */
  function onePerEntry(items) {
    const seen = new Set();
    const kept = [];
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || item.target !== 'experience') continue;
      const key = Number.isInteger(item.index) ? `i:${item.index}` : `a:${norm(item.about)}`;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      kept.push(item);
    }
    return kept;
  }

  root.JMAdviceMatch = { norm, companyCore, namesOf, concerns, forExperience, onePerEntry };
})(typeof globalThis !== 'undefined' ? globalThis : this);
