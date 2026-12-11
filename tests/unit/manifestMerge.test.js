import { describe, it, expect } from 'vitest';
import { mergeManifest, unionList, describeFragment } from '../../scripts/merge-manifest.mjs';

const base = {
  manifest_version: 3,
  name: 'JobMatch AI',
  version: '1.0.7',
  permissions: ['storage', 'activeTab', 'webNavigation'],
  host_permissions: ['https://api.openai.com/*'],
  background: { service_worker: 'background.js', type: 'module' },
};

describe('unionList', () => {
  it('appends without duplicating and keeps order', () => {
    expect(unionList(['a', 'b'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('handles a missing side', () => {
    expect(unionList(undefined, ['x'])).toEqual(['x']);
    expect(unionList(['x'], undefined)).toEqual(['x']);
  });
});

describe('mergeManifest', () => {
  it('unions permissions rather than replacing them', () => {
    const merged = mergeManifest(base, { permissions: ['tabs', 'scripting'] });
    expect(merged.permissions).toEqual(['storage', 'activeTab', 'webNavigation', 'tabs', 'scripting']);
  });

  it('unions host permissions', () => {
    const merged = mergeManifest(base, { host_permissions: ['http://oto-server:8140/*'] });
    expect(merged.host_permissions).toEqual(['https://api.openai.com/*', 'http://oto-server:8140/*']);
  });

  it('lets a variant override its name and key', () => {
    const merged = mergeManifest(base, { name: 'JobMatch AI (oto-contract)', key: 'PRIVATEKEY' });
    expect(merged.name).toBe('JobMatch AI (oto-contract)');
    expect(merged.key).toBe('PRIVATEKEY');
    expect(merged.version).toBe('1.0.7');
  });

  it('never mutates the base manifest — the public build depends on it', () => {
    const snapshot = JSON.parse(JSON.stringify(base));
    mergeManifest(base, { permissions: ['tabs'], name: 'x' });
    expect(base).toEqual(snapshot);
  });

  it('concatenates content scripts instead of replacing them', () => {
    const withScripts = { ...base, content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'] }] };
    const merged = mergeManifest(withScripts, { content_scripts: [{ matches: ['<all_urls>'], js: ['capture.js'] }] });
    expect(merged.content_scripts).toHaveLength(2);
    expect(merged.content_scripts[1].js).toEqual(['capture.js']);
  });

  it('leaves the base untouched for an empty fragment', () => {
    expect(mergeManifest(base, {})).toEqual(base);
  });
});

describe('describeFragment', () => {
  it('names exactly what the variant adds', () => {
    const { addedPermissions, addedHosts } = describeFragment(base, {
      permissions: ['storage', 'tabs'],
      host_permissions: ['http://oto-server:8140/*'],
    });
    expect(addedPermissions).toEqual(['tabs']);
    expect(addedHosts).toEqual(['http://oto-server:8140/*']);
  });
});
