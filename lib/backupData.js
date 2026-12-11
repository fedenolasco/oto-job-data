/**
 * Backup format for everything this extension stores in chrome.storage.local.
 *
 * Kept separate from profile.js so the shape and its validation are testable: a
 * backup that silently drops a key, or an import that accepts a file it does not
 * understand, is worse than no backup at all — it looks like a restore until the
 * day you need it.
 *
 * Format:
 *   {
 *     "format": "jobmatchai-backup",
 *     "formatVersion": 1,
 *     "extensionVersion": "1.0.7",
 *     "exportedAt": "2026-12-11T12:00:00.000Z",
 *     "data": { "<storage key>": <value>, ... }
 *   }
 *
 * Only known storage keys are exported or imported. An unknown key in a file is
 * ignored rather than written, so a corrupted or hostile file cannot plant
 * arbitrary storage the rest of the extension will later read.
 */
(function (root) {
  'use strict';

  const FORMAT = 'jobmatchai-backup';
  const FORMAT_VERSION = 1;

  // Every key the extension writes. Adding a new one means adding it here, or the
  // backup will silently omit it — which is why this list lives next to the tests.
  const STORAGE_KEYS = [
    'profile',
    'qaList',
    'qaDismissedDefaults',
    'savedJobs',
    'appliedJobs',
    'aiSettings',
    'aiModels',
    'tailoredResumeCounter',
  ];

  /**
   * Builds the backup object from a snapshot of chrome.storage.local.
   * @param {Object} storage  the object returned by chrome.storage.local.get(null)
   * @param {Object} [meta]   { extensionVersion, now: Date }
   */
  function build(storage, meta) {
    const options = meta || {};
    const now = options.now instanceof Date ? options.now : new Date();
    const data = {};
    STORAGE_KEYS.forEach(key => {
      if (Object.prototype.hasOwnProperty.call(storage || {}, key)) {
        data[key] = storage[key];
      }
    });
    return {
      format: FORMAT,
      formatVersion: FORMAT_VERSION,
      extensionVersion: options.extensionVersion || '',
      exportedAt: now.toISOString(),
      data,
    };
  }

  /**
   * Parses and validates a backup file. Throws an Error with a message meant for
   * the person looking at the screen — never a bare JSON.parse failure.
   * @param {string} text
   * @returns {{ data: Object, meta: { formatVersion: number, exportedAt: string, extensionVersion: string, ignoredKeys: string[] } }}
   */
  function parse(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      throw new Error('That file is not valid JSON — nothing was imported.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('That file is not a JobMatch AI backup — nothing was imported.');
    }
    if (parsed.format !== FORMAT) {
      throw new Error('That file was not exported by JobMatch AI — nothing was imported.');
    }
    if (!Number.isInteger(parsed.formatVersion) || parsed.formatVersion > FORMAT_VERSION) {
      throw new Error(
        `That backup was written by a newer version (format ${parsed.formatVersion}; this build understands ${FORMAT_VERSION}).`,
      );
    }
    if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
      throw new Error('That backup has no data section — nothing was imported.');
    }

    const data = {};
    const ignoredKeys = [];
    Object.keys(parsed.data).forEach(key => {
      if (STORAGE_KEYS.includes(key)) data[key] = parsed.data[key];
      else ignoredKeys.push(key);
    });
    if (Object.keys(data).length === 0) {
      throw new Error('That backup contains no data this build recognises — nothing was imported.');
    }

    return {
      data,
      meta: {
        formatVersion: parsed.formatVersion,
        exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : '',
        extensionVersion: typeof parsed.extensionVersion === 'string' ? parsed.extensionVersion : '',
        ignoredKeys,
      },
    };
  }

  /** A filename that sorts chronologically and names the build. */
  function filename(version, now) {
    const when = (now instanceof Date ? now : new Date()).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    return `jobmatchai-backup-${version || 'unknown'}-${when}.json`;
  }

  root.JMBackup = { FORMAT, FORMAT_VERSION, STORAGE_KEYS, build, parse, filename };
})(typeof globalThis !== 'undefined' ? globalThis : this);
