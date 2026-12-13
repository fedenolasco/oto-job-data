import { describe, it, expect } from 'vitest';
import '../../lib/resumeBuild.js';
import '../../lib/slotFlow.js';

const { chooseSlot, jobKey, hasContent } = globalThis.JMSlotFlow;

const master = { name: 'Fede Nolasco', currentTitle: 'Principal AI Architect', experience: [{ title: 'Founder' }], skills: ['Python'] };
const tailored = (role) => ({ name: 'Fede Nolasco', currentTitle: role, experience: [{ title: role }], skills: [] });
const metaFor = (jobs) => [
  { name: 'Master', locked: true, job: null, review: { summary: false, skills: false, experience: {} }, generatedAt: '' },
  ...jobs.map((job, i) => ({
    name: job ? `job ${i + 2}` : '',
    locked: false,
    job: job || null,
    review: { summary: false, skills: false, experience: {} },
    generatedAt: '',
  })),
];

const presidio = { role: 'Principal AI Architect', company: 'Presidio', url: 'https://jobs.test/1' };
const orsted = { role: 'Head of Data', company: 'Ørsted', url: 'https://jobs.test/2' };

describe('which slot a job analysis tailors', () => {
  it('refuses to tailor anything without a master profile', () => {
    const out = chooseSlot({ slots: [null, null, null], meta: metaFor([]), job: presidio, activeSlot: 0 });
    expect(out.action).toBe('no-master');
  });

  it('copies the master into the first free slot, and never into the master itself', () => {
    const out = chooseSlot({ slots: [master, null, null], meta: metaFor([]), job: presidio, activeSlot: 0 });
    expect(out).toMatchObject({ action: 'copy', index: 1 });
  });

  it('takes the second slot when the first is already tailored', () => {
    const out = chooseSlot({ slots: [master, tailored('Other'), null], meta: metaFor([orsted]), job: presidio, activeSlot: 0 });
    expect(out).toMatchObject({ action: 'copy', index: 2 });
  });

  it('reuses the slot that already tailors this very job, by URL', () => {
    const out = chooseSlot({
      slots: [master, tailored('Principal'), null],
      meta: metaFor([presidio]),
      job: { ...presidio, url: 'https://jobs.test/1?utm=x' },
      activeSlot: 0,
    });
    // A different URL is a different posting: this one gets a free slot, not the other job's resume.
    expect(out.action).toBe('copy');
    const same = chooseSlot({ slots: [master, tailored('Principal'), null], meta: metaFor([presidio]), job: presidio, activeSlot: 0 });
    expect(same).toMatchObject({ action: 'reuse', index: 1 });
  });

  it('reuses by role and company when the posting has no URL', () => {
    const job = { role: 'Principal AI Architect', company: 'Presidio' };
    const out = chooseSlot({ slots: [master, tailored('Principal'), null], meta: metaFor([job]), job, activeSlot: 0 });
    expect(out).toMatchObject({ action: 'reuse', index: 1 });
  });

  it('asks when every tailored slot is taken — and lists both, never picking one', () => {
    const out = chooseSlot({
      slots: [master, tailored('One'), tailored('Two')],
      meta: metaFor([presidio, orsted]),
      job: { role: 'New role', company: 'New co', url: 'https://jobs.test/3' },
      activeSlot: 0,
    });
    expect(out.action).toBe('ask');
    expect(out.candidates).toEqual([1, 2]);
  });

  it('tailors the slot being re-analysed, even when other slots are free', () => {
    const out = chooseSlot({ slots: [master, tailored('This one'), null], meta: metaFor([presidio]), job: orsted, activeSlot: 1 });
    expect(out).toMatchObject({ action: 'reuse', index: 1 });
  });

  it('counts a profile with only a name as taken — it is somebody\'s work, not an empty box', () => {
    expect(hasContent({ name: 'Fede' })).toBe(true);
    expect(hasContent({})).toBe(false);
    expect(hasContent(null)).toBe(false);
    const out = chooseSlot({ slots: [master, { name: 'Fede' }, null], meta: metaFor([null]), job: presidio, activeSlot: 0 });
    expect(out).toMatchObject({ action: 'copy', index: 2 });
  });

  it('keys a job by URL when it has one, and not at all when it has neither', () => {
    expect(jobKey({ url: ' https://x/1 ' })).toBe('url:https://x/1');
    expect(jobKey({ role: 'Head  of Data', company: 'Ørsted' })).toBe('role:head of data@ørsted');
    expect(jobKey({ role: 'Only A Role' })).toBe('');
    expect(jobKey(null)).toBe('');
  });
});
