import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

/**
 * Every message must be painted by the theme it is shown in.
 *
 * A toast is a surface, not a line of text: it used to take `--jm-text` as its background, which in a
 * dark theme is near-white — so the message arrived as white on near-white and its `good`/`error` class
 * could not be seen at all. The same pale-red and pale-green literals were sitting in the panel's status
 * rules and in the upload/test results.
 *
 * These checks fail if a message style goes back to a literal, or if a theme stops defining the tokens
 * its messages need — because a missing token does not throw, it silently renders somebody else's colour.
 */
const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');
const read = name => readFileSync(join(repo, name), 'utf8');

/** The literals the light theme used to hardcode, which must not appear inside message rules. */
const LITERALS = ['#d1fae5', '#fee2e2', '#059669', '#dc2626', '#b91c1c', '#fecaca'];

function messageRules(source, selectors) {
  return selectors
    .flatMap(selector => {
      const pattern = new RegExp(`\\.${selector}\\b[^{]*\\{[^}]*\\}`, 'g');
      return source.match(pattern) || [];
    })
    .join('\n');
}

describe('message colours come from the theme', () => {
  it('the page toasts and statuses name no fixed colour', () => {
    const html = read('profile.html');
    const rules = messageRules(html, ['toast', 'test-result', 'upload-status', 'score-badge', 'refresh-status']);
    expect(rules.length).toBeGreaterThan(200);
    for (const literal of LITERALS) {
      expect(rules, `${literal} is still hardcoded in a message rule`).not.toContain(literal);
    }
  });

  it('the panel status bars name no fixed colour', () => {
    const js = read('content.js');
    const rules = messageRules(js, ['jm-status', 'jm-advice-note']);
    expect(rules.length).toBeGreaterThan(200);
    for (const literal of LITERALS) {
      expect(rules, `${literal} is still hardcoded in a panel status rule`).not.toContain(literal);
    }
  });

  it('every theme defines good, bad and warn, on both surfaces', () => {
    const html = read('profile.html');
    const js = read('content.js');
    for (const source of [html, js]) {
      for (const token of ['--jm-good-bg', '--jm-good-text', '--jm-bad-bg', '--jm-bad-text', '--jm-warn-bg', '--jm-warn-text']) {
        const count = (source.match(new RegExp(`${token}:`, 'g')) || []).length;
        // four themes: the light default, dark, warm and otomuzo
        expect(count, `${token} is defined in ${count} themes, expected 4`).toBe(4);
      }
    }
  });

  it('a toast has its own surface tokens, so it can never be text-coloured', () => {
    const html = read('profile.html');
    expect((html.match(/--jm-toast-bg:/g) || []).length).toBe(4);
    expect((html.match(/--jm-toast-text:/g) || []).length).toBe(4);
    const toast = html.match(/\.toast \{[^}]*\}/)[0];
    expect(toast).toContain('var(--jm-toast-bg)');
    expect(toast).toContain('var(--jm-toast-text)');
    expect(toast).not.toContain('var(--jm-text)');
  });
});
