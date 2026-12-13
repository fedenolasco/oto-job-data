/**
 * The line that says which job the rewrite advice belongs to.
 *
 * Advice shown beside a CV is advice for one advert. A title alone is not enough to recognise it a
 * day later — two adverts can share a title, and a title is exactly what every advert at a company
 * has in common. So the stamp carries what identifies the posting: role, employer, when it was posted,
 * and when it was analysed.
 *
 * The two dates are deliberately different words, because they are different facts. "Posted" is the
 * advert's own date and may be unknown; "analysed" is ours and is always known. A stamp that showed
 * today's date under the word "posted" would be a small lie about the advert.
 */
(function (root) {
  'use strict';

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** A date as `3 Dec 2026`, from an ISO string, epoch ms, or Date. Empty when unreadable. */
  function formatDate(value) {
    if (value == null || value === '') return '';
    let date = null;
    if (value instanceof Date) date = value;
    else if (typeof value === 'number') date = new Date(value);
    else {
      const text = String(value).trim();
      if (!text) return '';
      date = new Date(text);
      if (Number.isNaN(date.getTime())) {
        // "2026-12-03" alone is parsed as UTC midnight everywhere; anything else unparseable is empty.
        const iso = /^\d{4}-\d{2}-\d{2}/.test(text) ? new Date(`${text.slice(0, 10)}T00:00:00`) : null;
        date = iso;
      }
    }
    if (!date || Number.isNaN(date.getTime())) return '';
    return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
  }

  function clean(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  /**
   * @param {object} last  `jm_lastAnalysis`: { title, company, postedAt, at, url }
   * @returns {{primary: string, secondary: string}}
   *   primary   — "Principal AI Architect — Presidio", or "the last job you analysed"
   *   secondary — "Posted 3 Dec 2026 · analysed 13 Dec 2026", or only the half that is known
   */
  function jobStamp(last) {
    const title = clean(last && last.title);
    const company = clean(last && last.company);
    let primary;
    if (title && company) primary = `${title} — ${company}`;
    else if (title) primary = title;
    else if (company) primary = company;
    else primary = 'the last job you analysed';

    const posted = formatDate(last && last.postedAt);
    const analysed = formatDate(last && last.at);
    const parts = [];
    if (posted) parts.push(`Posted ${posted}`);
    if (analysed) parts.push(`analysed ${analysed}`);
    const secondary = parts.join(' \u00b7 ');
    // Capitalise whichever half leads: a line starting "analysed" reads as a fragment.
    return { primary, secondary: secondary ? secondary.charAt(0).toUpperCase() + secondary.slice(1) : '' };
  }

  root.JMJobStamp = { formatDate, jobStamp };
})(typeof globalThis !== 'undefined' ? globalThis : this);
