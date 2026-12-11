/**
 * Migration for the stored Q&A list.
 *
 * Kept out of profile.js so it can be unit-tested: the failure it exists to
 * prevent is silent — a saved list keeps the dropdown options it was created
 * with, so a question whose option list grows (Country went from ten entries to
 * the full list) keeps showing the old ten forever, and newly added questions
 * never appear at all.
 *
 * Rules:
 *   1. Built-in questions are rebuilt from the current defaults, in default order,
 *      so new options and new questions reach people who already saved a list.
 *   2. The user's answer is always preserved.
 *   3. A built-in the user removed on purpose (listed in `dismissed`) is not
 *      re-added — removing a question is a choice, not a gap.
 *   4. Entries that match no default are user-custom: kept verbatim, after the
 *      built-ins.
 */
(function (root) {
  'use strict';

  function migrate(stored, defaults, dismissedQuestions) {
    const list = Array.isArray(stored) ? stored : [];
    const defaultList = Array.isArray(defaults) ? defaults : [];
    const dismissed = new Set(Array.isArray(dismissedQuestions) ? dismissedQuestions : []);

    const defaultsByQuestion = {};
    defaultList.forEach(d => { defaultsByQuestion[d.question] = d; });
    const storedByQuestion = {};
    list.forEach(item => { storedByQuestion[item.question] = item; });

    let changed = false;
    const migrated = [];

    defaultList.forEach(def => {
      const item = storedByQuestion[def.question];
      if (!item) {
        if (!dismissed.has(def.question)) {
          changed = true;
          migrated.push({ ...def, answer: '' });
        }
        return;
      }
      const optionsDiffer = def.type === 'dropdown'
        && JSON.stringify(item.options || []) !== JSON.stringify(def.options || []);
      const showWhenDiffers = JSON.stringify(item.showWhen || null) !== JSON.stringify(def.showWhen || null);
      if (item.type !== def.type || optionsDiffer || showWhenDiffers) {
        changed = true;
        migrated.push({
          ...item,
          type: def.type,
          ...(def.type === 'dropdown' ? { options: def.options } : {}),
          ...(def.showWhen ? { showWhen: def.showWhen } : {}),
        });
        return;
      }
      migrated.push(item);
    });

    list.forEach(item => {
      if (!defaultsByQuestion[item.question]) migrated.push(item);
    });

    return { list: migrated, changed };
  }

  root.JMQaMigration = { migrate };
})(typeof globalThis !== 'undefined' ? globalThis : this);
