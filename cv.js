/**
 * The generated CV: a rendering of one resume slot, in the house style.
 *
 * It is deliberately not a generator. Everything on the page comes from the slot the user reviewed —
 * the summary as they left it, the descriptions as they wrote them, the skill tag lines as they
 * ticked them. The only decisions here are what is shown (visible / hidden / earlier roles) and how it
 * is laid out, and both are made in `lib/cvLayout.js` where they are tested.
 *
 * The gate is the point: a tailored CV is built only when every section has been reviewed for that
 * job. The master is always buildable because nothing edits it.
 */
(function () {
  'use strict';

  const B = window.JMResumeBuild;
  const L = window.JMCvLayout;

  function slotFromLocation() {
    const match = /(?:#|&|\?)slot=(\d+)/.exec(window.location.hash + window.location.search);
    const index = match ? Number(match[1]) : 0;
    const limit = B ? B.SLOT_COUNT : 10;
    return Number.isInteger(index) && index >= 0 && index < limit ? index : 0;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function renderHead(model) {
    const head = el('header', 'cv-head');
    if (model.name) head.appendChild(el('h1', 'cv-name', model.name));
    if (model.currentTitle) head.appendChild(el('p', 'cv-title', model.currentTitle));
    if (model.contact.length) {
      const contact = el('p', 'cv-contact');
      model.contact.forEach(line => contact.appendChild(el('span', null, line)));
      head.appendChild(contact);
    }
    return head;
  }

  /**
   * Experience as a list of blocks rather than one section: a section is taller than a page on a long
   * CV, and a page that cannot fit a whole section would push the entire history to page two and leave
   * page one holding a name.
   */
  function renderRoles(roles) {
    const blocks = [el('h2', 'cv-label', 'Experience')];
    roles.forEach(role => {
      const article = el('article', 'cv-role');
      const head = el('div', 'cv-role-head');
      head.appendChild(el('span', 'cv-role-title', role.title));
      if (role.dates) head.appendChild(el('span', 'cv-role-dates', role.dates));
      article.appendChild(head);
      if (role.company) article.appendChild(el('div', 'cv-role-company', role.company));
      if (role.description) article.appendChild(el('p', 'cv-role-body', role.description));
      if (role.skills.length) {
        const skills = el('p', 'cv-role-skills');
        role.skills.forEach(skill => skills.appendChild(el('span', null, skill)));
        article.appendChild(skills);
      }
      blocks.push(article);
    });
    return blocks;
  }

  /** One line per early role: dates, title, employer. No description — the house CV's own rule. */
  function renderEarlyRoles(roles) {
    const section = el('section', 'cv-section');
    section.appendChild(el('h2', 'cv-label', 'Earlier Roles'));
    const list = el('ul', 'cv-early');
    roles.forEach(role => {
      const item = el('li');
      item.appendChild(el('span', 'dates', role.dates || ''));
      const text = [role.title, role.company].filter(Boolean).join(', ');
      item.appendChild(el('span', null, text));
      list.appendChild(item);
    });
    section.appendChild(list);
    return section;
  }

  function renderSkills(skills) {
    if (!skills.length) return null;
    const section = el('section', 'cv-section');
    section.appendChild(el('h2', 'cv-label', 'Skills'));
    section.appendChild(el('p', 'cv-role-skills', skills.join(' \u00b7 ')));
    return section;
  }

  function renderEducation(education, certifications, skills) {
    if (!education.length && !certifications.length) return null;
    const section = el('section', 'cv-section');
    section.appendChild(el('h2', 'cv-label', 'Education & Certifications'));
    education.forEach(item => {
      const line = el('p', 'cv-edu');
      line.appendChild(el('strong', null, item.degree || ''));
      if (item.school) line.appendChild(el('span', 'school', ' — ' + item.school));
      if (item.dates) line.appendChild(el('span', 'school', ' · ' + item.dates));
      section.appendChild(line);
    });
    if (certifications.length) {
      const list = el('ul', 'cv-list');
      certifications.forEach(cert => list.appendChild(el('li', null, cert)));
      section.appendChild(list);
    }
    return section;
  }

  /**
   * Put the sections on pages.
   *
   * The house CV is two pages and this build does not claim to guarantee that: the page measures what
   * it drew and says so, because `.page` clips silently and a third page that nobody mentions is how a
   * CV arrives one page longer than the brief.
   */
  function paginate(sections) {
    const blocks = sections.flat().filter(Boolean);
    const pagesHost = document.getElementById('pages');
    pagesHost.innerHTML = '';
    let page = el('div', 'page');
    pagesHost.appendChild(page);
    const limit = page.getBoundingClientRect().height || 1122; // A4 at 96dpi, before styles settle

    blocks.forEach(block => {
      page.appendChild(block);
      if (page.scrollHeight > limit + 4) {
        page.removeChild(block);
        page = el('div', 'page');
        pagesHost.appendChild(page);
        page.appendChild(block);
      }
    });

    const pages = Array.from(pagesHost.children);
    pages.forEach((node, i) => {
      const footer = el('div', 'page-footer', `Page ${i + 1} of ${pages.length}`);
      node.appendChild(footer);
    });
    return pages.length;
  }

  function showGate(message, slot) {
    const gate = document.getElementById('gate');
    const text = document.getElementById('gateText');
    const link = document.getElementById('gateLink');
    gate.style.display = 'block';
    text.textContent = message;
    link.href = `profile.html#slot=${slot}`;
    document.getElementById('toolbar').style.display = 'none';
  }

  async function main() {
    if (window.JMBrand) document.title = window.JMBrand.name + ' — CV';
    const slot = slotFromLocation();
    let store;
    try {
      store = await chrome.storage.local.get(['profileSlots', 'slotMeta']);
    } catch (e) {
      showGate('This page could not read your resumes: ' + e.message, slot);
      return;
    }
    const profiles = Array.isArray(store.profileSlots) ? store.profileSlots : [];
    const meta = Array.isArray(store.slotMeta) ? store.slotMeta : [];
    const profile = profiles[slot] || null;
    const entry = B ? B.metaFor(meta, slot) : { name: '', locked: slot === 0, job: null, review: {}, generatedAt: '' };

    if (!L) {
      showGate('The CV layout could not be loaded. Reinstall the extension.', slot);
      return;
    }

    const verdict = B
      ? B.canGenerate({ meta: entry, index: slot, profiles, experienceCount: (profile && profile.experience ? profile.experience.length : 0) })
      : { ok: true };
    if (!verdict.ok) {
      showGate(L.gateMessage(verdict), slot);
      return;
    }

    const model = L.buildCvModel(profile);
    const sections = [
      renderHead(model),
      model.summary ? sectionWith('Profile', [el('p', 'cv-profile', model.summary)]) : null,
      model.roles.length ? renderRoles(model.roles) : null,
      model.earlyRoles.length ? renderEarlyRoles(model.earlyRoles) : null,
      renderEducation(model.education, model.certifications),
      renderSkills(model.skills),
    ];

    const count = paginate(sections);
    const toolbar = document.getElementById('toolbar');
    const label = document.getElementById('cvLabel');
    label.textContent = `${B ? B.displayName(entry, slot, !!profile) : 'CV'} · ${count} page${count === 1 ? '' : 's'}`;

    // Two pages is the house rule; say when the CV has outgrown it rather than letting the count
    // scroll past in a footer.
    const budget = L.pageBudget(count);
    const warn = document.getElementById('cvWarn');
    if (!budget.ok && warn) {
      warn.textContent = budget.message;
      warn.style.display = 'block';
    }

    document.getElementById('docxBtn').addEventListener('click', () => downloadDocx(model, label.textContent, slot));
    const edit = document.getElementById('editLink');
    edit.href = `profile.html#slot=${slot}`;
    toolbar.style.display = 'flex';
    document.getElementById('printBtn').addEventListener('click', () => window.print());
  }

  /**
   * The .docx of the same CV, built in the worker from the model this page drew.
   *
   * Sending the model rather than the profile is deliberate: the document cannot disagree with the
   * page about a hidden role or a tag line, because it is given what the page already decided.
   */
  async function downloadDocx(model, slotLabel, slot) {
    const button = document.getElementById('docxBtn');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Building…';
    try {
      const result = await chrome.runtime.sendMessage({ type: 'BUILD_CV_FILE', model, slotLabel });
      if (!result || !result.bytesBase64) throw new Error((result && result.error) || 'no file came back');
      const binary = atob(result.bytesBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: result.mime });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = result.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      const warn = document.getElementById('cvWarn');
      warn.textContent = 'Could not build the .docx: ' + (error && error.message ? error.message : error);
      warn.style.display = 'block';
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  function sectionWith(labelText, children) {
    const section = el('section', 'cv-section');
    section.appendChild(el('h2', 'cv-label', labelText));
    children.forEach(child => section.appendChild(child));
    return section;
  }

  document.addEventListener('DOMContentLoaded', main);
})();
