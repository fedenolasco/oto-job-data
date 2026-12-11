import { describe, it, expect } from 'vitest';
import '../../lib/backupData.js';

const { build, parse, filename, STORAGE_KEYS, FORMAT, FORMAT_VERSION } = globalThis.JMBackup;

const snapshot = {
  profile: { name: 'Fede', resumeFileName: 'cv.pdf' },
  qaList: [{ question: 'Country', answer: 'Ireland' }],
  savedJobs: [{ url: 'https://example.com/job/1' }],
  aiSettings: { provider: 'gemini', apiKey: 'secret-key', keys: { gemini: 'secret-key' } },
  unrelatedChromeThing: 'must not be exported',
};

describe('backup build', () => {
  it('carries every known storage key and nothing else', () => {
    const backup = build(snapshot, { extensionVersion: '1.0.7', now: new Date('2026-12-11T10:00:00Z') });
    expect(backup.format).toBe(FORMAT);
    expect(backup.formatVersion).toBe(FORMAT_VERSION);
    expect(backup.extensionVersion).toBe('1.0.7');
    expect(backup.exportedAt).toBe('2026-12-11T10:00:00.000Z');
    expect(Object.keys(backup.data).sort()).toEqual(['aiSettings', 'profile', 'qaList', 'savedJobs']);
    expect(backup.data).not.toHaveProperty('unrelatedChromeThing');
  });

  it('keeps API keys — the part nobody can retype', () => {
    const backup = build(snapshot, {});
    expect(backup.data.aiSettings.keys.gemini).toBe('secret-key');
  });

  it('omits keys that were never stored', () => {
    const backup = build({ profile: { name: 'x' } }, {});
    expect(Object.keys(backup.data)).toEqual(['profile']);
  });

  it('survives an empty storage', () => {
    expect(build({}, {}).data).toEqual({});
  });
});

describe('backup parse', () => {
  const roundTrip = () => JSON.stringify(build(snapshot, { extensionVersion: '1.0.7' }));

  it('round-trips a backup without losing a value', () => {
    const { data } = parse(roundTrip());
    expect(data.profile).toEqual(snapshot.profile);
    expect(data.aiSettings.keys.gemini).toBe('secret-key');
    expect(data.savedJobs).toHaveLength(1);
  });

  it('refuses a file that is not JSON, in words a person can act on', () => {
    expect(() => parse('not json')).toThrow(/not valid JSON/);
  });

  it('refuses JSON that is not a JobMatch backup', () => {
    expect(() => parse(JSON.stringify({ hello: 'world' }))).toThrow(/not exported by JobMatch AI/);
  });

  it('refuses a backup written by a newer format', () => {
    const text = JSON.stringify({ format: FORMAT, formatVersion: FORMAT_VERSION + 1, data: { profile: {} } });
    expect(() => parse(text)).toThrow(/newer version/);
  });

  it('ignores unknown sections instead of writing them to storage', () => {
    const text = JSON.stringify({
      format: FORMAT,
      formatVersion: FORMAT_VERSION,
      data: { profile: { name: 'x' }, evil: 'planted' },
    });
    const { data, meta } = parse(text);
    expect(data).toEqual({ profile: { name: 'x' } });
    expect(meta.ignoredKeys).toEqual(['evil']);
  });

  it('refuses a backup with nothing it recognises', () => {
    const text = JSON.stringify({ format: FORMAT, formatVersion: FORMAT_VERSION, data: { only: 1 } });
    expect(() => parse(text)).toThrow(/no data this build recognises/);
  });
});

describe('backup filename', () => {
  it('names the build and sorts chronologically', () => {
    const name = filename('1.0.7', new Date('2026-12-11T09:05:03Z'));
    expect(name).toBe('jobmatchai-backup-1.0.7-2026-12-11-09-05-03.json');
  });
});

describe('storage key list', () => {
  it('matches the keys the extension actually writes', () => {
    for (const key of ['profile', 'qaList', 'savedJobs', 'appliedJobs', 'aiSettings', 'aiModels']) {
      expect(STORAGE_KEYS).toContain(key);
    }
  });
});
