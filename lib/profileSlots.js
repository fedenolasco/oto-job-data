/**
 * Profile-slot helpers.
 *
 * The copy has one failure mode worth testing: a shallow copy. If the new slot
 * shares objects with the original, tailoring the copy silently rewrites the
 * profile it was copied from — and the damage only shows up later, in an
 * application sent with the wrong resume.
 */
(function (root) {
  'use strict';

  /** Deep, independent clone. Returns null for an empty slot. */
  function cloneProfile(profile) {
    if (!profile || typeof profile !== 'object') return null;
    return JSON.parse(JSON.stringify(profile));
  }

  /**
   * Returns a new slots array with `slots[to]` set to an independent copy of
   * `slots[from]`. Neither input array nor the source profile is mutated.
   */
  function copyProfileToSlot(slots, from, to) {
    const source = Array.isArray(slots) ? slots : [null, null, null];
    if (from === to) return source.slice();
    const next = source.slice();
    next[to] = cloneProfile(source[from]);
    return next;
  }

  root.JMProfileSlots = { cloneProfile, copyProfileToSlot };
})(typeof globalThis !== 'undefined' ? globalThis : this);
