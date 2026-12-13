/**
 * @file profile.js
 * @description Manages the full-page Profile tab for the JobMatchAI Chrome extension.
 *
 * Responsibilities:
 *   - Resume upload and text extraction (PDF via pdf.js, DOCX via mammoth)
 *   - AI-powered resume parsing via the background service worker (PARSE_RESUME)
 *   - Editable profile form: contact info, skills, certifications, experience,
 *     education, and projects — all kept in sync with the in-memory `profileData` object
 *   - Multi-slot resume management: up to 3 named resume profiles that can be
 *     switched, renamed, and persisted independently in chrome.storage.local
 *   - Q&A list: a set of pre-filled answers to common job-application questions,
 *     backed by DEFAULT_QA_QUESTIONS; supports category filtering and migration of
 *     stored entries to keep type/options in sync with the current defaults
 *   - AI provider settings: provider dropdown, model selection, API key, temperature
 *   - Applied jobs tracker: loads the saved application log and renders a sortable table
 *   - Stats dashboard: computes aggregate match-score stats and top missing skills
 *     directly from the jm_analysisCache entry in chrome.storage.local
 *   - Hash-based navigation so external pages can deep-link to a specific tab
 *     (e.g. profile.html#settings)
 */

// ─── State variables ─────────────────────────────────────────────────────────

/**
 * In-memory representation of the currently active resume profile.
 * Populated from chrome.storage via GET_PROFILE on init, updated by the form,
 * and flushed to the active slot on every save.
 * @type {{
 *   name: string, email: string, phone: string, location: string,
 *   linkedin: string, website: string, summary: string,
 *   skills: string[], experience: Object[], education: Object[],
 *   certifications: string[], projects: Object[],
 *   resumeFileName?: string
 * }}
 */
let profileData = {
  name: '', email: '', phone: '', location: '',
  linkedin: '', website: '', summary: '',
  skills: [], experience: [], education: [],
  certifications: [], projects: []
};

/**
 * Tracks whether the profile form has unsaved changes.
 * Set to true on any form edit; reset to false after a successful save.
 * @type {boolean}
 */
let profileDirty = false;

/**
 * Timer ID for the debounced autosave. Cleared and reset on every edit
 * so we only save once the user stops typing for 2 seconds.
 * @type {number|null}
 */
let autosaveTimer = null;

/**
 * Marks the profile as dirty, highlights the save button, and schedules
 * an autosave after 2 seconds of inactivity.
 */
function markProfileDirty() {
  profileDirty = true;
  const btn = document.getElementById('saveProfileBtn');
  if (btn) btn.style.background = 'var(--jm-warn-bg)';

  // The reminder shows whatever the setting: with auto-save on it is a two-second flicker that says the
  // edit was noticed; with it off it is the only thing between a paragraph and a tab closed in the wrong
  // second.
  showSaveReminder();

  if (jmAutoSave) {
    // Debounced autosave: reset timer on every change, save after 2s idle
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => autoSaveProfile(), 2000);
  } else if (autosaveTimer) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
}

/** The floating "Unsaved changes" reminder. */
function showSaveReminder() {
  const chip = document.getElementById('saveReminder');
  if (chip) chip.classList.add('show');
}

function hideSaveReminder() {
  const chip = document.getElementById('saveReminder');
  if (chip) chip.classList.remove('show');
}

/**
 * Silently saves the profile without user interaction.
 * Syncs form fields, saves to storage, and updates slot data.
 */
async function autoSaveProfile() {
  if (!profileDirty) return;

  // Sync plain text fields from the form
  profileData.name     = document.getElementById('pName').value.trim();
  profileData.email    = document.getElementById('pEmail').value.trim();
  profileData.phone    = document.getElementById('pPhone').value.trim();
  profileData.location = document.getElementById('pLocation').value.trim();
  profileData.linkedin = document.getElementById('pLinkedin').value.trim();
  profileData.website  = document.getElementById('pWebsite').value.trim();
  profileData.summary  = document.getElementById('pSummary').value.trim();

  try {
    await sendMessage({ type: 'SAVE_PROFILE', profile: profileData });
    profileSlots[activeSlot] = JSON.parse(JSON.stringify(profileData));
    await chrome.storage.local.set({ profileSlots });
    updateSlotButtons();
    markProfileClean();
    const btn = document.getElementById('saveProfileBtn');
    if (btn) {
      btn.textContent = 'Saved';
      setTimeout(() => { btn.textContent = 'Save Profile'; }, 1500);
    }
  } catch (_) {
    // Silent fail — user can still use the manual save button
  }
}

/**
 * Marks the profile as clean and reverts the save button to its default style.
 */
function markProfileClean() {
  profileDirty = false;
  hideSaveReminder();
  const btn = document.getElementById('saveProfileBtn');
  if (btn) btn.style.background = '';
}

// Warn the user when navigating away with unsaved profile changes
window.addEventListener('beforeunload', (e) => {
  if (profileDirty) { e.preventDefault(); }
});

/**
 * In-memory list of Q&A entries displayed in the Q&A tab.
 * Each entry: { question, answer, category, type, options? }
 * Loaded from storage on init and flushed via SAVE_QA_LIST.
 * @type {Array<{question: string, answer: string, category: string, type: string, options?: string[]}>}
 */
let qaList = [];

/**
 * Registry of available AI providers fetched from the background on init.
 * Keyed by provider ID (e.g. 'anthropic', 'openai').  Used to populate the
 * provider dropdown and drive per-provider model lists / key placeholders.
 * @type {Object.<string, {name: string, models: Object[], defaultModel: string, keyPlaceholder: string, hint: string, free?: boolean}>}
 */
let providerData = {};

// ─── Helper utilities ─────────────────────────────────────────────────────────

/**
 * Wraps chrome.runtime.sendMessage in a Promise so callers can use async/await.
 * Rejects on runtime errors, missing responses, or when the background signals
 * `success: false`.
 *
 * @param {Object} msg - Message object with at minimum a `type` string field.
 * @returns {Promise<*>} Resolves with `resp.data` from the background handler.
 */
function sendMessage(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      // chrome.runtime.lastError is set when the message could not be delivered
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      // A null/undefined response means the background script did not reply at all
      if (!resp) return reject(new Error('No response from background'));
      // The background signals logical failure via resp.success === false
      if (!resp.success) return reject(new Error(resp.error));
      resolve(resp.data);
    });
  });
}

/**
 * Briefly displays a toast notification at the bottom of the page.
 * The 'show' class triggers a CSS transition; it is removed after 2.5 s.
 *
 * `kind` paints the message in the current theme: `good` for something that worked, `error` for
 * something that did not, `info` for anything else. A refusal must not look like a success — the
 * colour is the only thing that separates "Settings saved!" from "Error: no API key".
 *
 * @param {string} msg - Human-readable message to display.
 * @param {'good'|'error'|'info'} [kind] - What the message reports.
 */
function showToast(msg, kind = 'info') {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('good', 'error', 'info');
  el.classList.add(kind);
  // Restart the transition even when a second toast arrives while the first is still on screen.
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.remove('show'), 2500);
}

/**
 * Updates the status text below the upload zone with a semantic type class
 * ('loading' | 'success' | 'error') so CSS can colour it appropriately.
 *
 * @param {string} text - Status message.
 * @param {string} type - One of 'loading', 'success', or 'error'.
 */
function setUploadStatus(text, type) {
  const el = document.getElementById('uploadStatus');
  el.textContent = text;
  // Replace all existing type classes with the new one
  el.className = 'upload-status ' + type;
}

/**
 * Replaces the upload zone's inner HTML with a "resume loaded" confirmation
 * that shows the file name and a hint to re-upload if desired.
 *
 * @param {string|null} fileName - The resume file name (or profile name) to display.
 */
function showResumeLoaded(fileName) {
  const zone = document.getElementById('uploadZone');
  const name = fileName || 'Resume';
  zone.innerHTML = `
    <div class="icon" style="color: #059669;">&#9989;</div>
    <div class="text" style="color: #059669; font-weight: 600;">${escapeHTML(name)}</div>
    <div class="hint">Resume loaded. Click or drag to upload a different one.</div>
  `;
}

// ─── Tab switching ────────────────────────────────────────────────────────────

/**
 * Attach click listeners to every `.tab` button.
 * Activating a tab deactivates all others and shows the matching `.tab-content`
 * panel.  Lazy-loads data for the 'applied' and 'stats' tabs on first reveal.
 */
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    // Deactivate all tabs and panels
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    tab.classList.add('active');
    // Show the corresponding panel; panel IDs follow the convention "tab-<name>"
    document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
    // Refresh data-heavy tabs every time they become visible
    if (tab.dataset.tab === 'applied') loadAppliedJobs();
    if (tab.dataset.tab === 'stats') renderStats();
    // A box that was hidden measured 0 and was left alone; now that it is visible, fit it.
    refitTextareas(document.getElementById('tab-' + tab.dataset.tab));
  });
});

// ─── Resume upload ────────────────────────────────────────────────────────────

/** DOM references kept at module scope so multiple listeners can share them. */
const uploadZone = document.getElementById('uploadZone');
const fileInput  = document.getElementById('fileInput');

// Clicking anywhere in the drop zone opens the OS file picker
uploadZone.addEventListener('click', () => fileInput.click());

// Drag-over: prevent default to allow the drop event and add visual feedback
uploadZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  uploadZone.classList.add('drag-over');
});

// Drag-leave: remove visual feedback when the dragged item leaves the zone
uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('drag-over'));

// Drop: extract the first dropped file and process it
uploadZone.addEventListener('drop', (e) => {
  e.preventDefault();
  uploadZone.classList.remove('drag-over');
  if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
});

// Standard <input type="file"> change event — also feeds into handleFile
fileInput.addEventListener('change', () => {
  if (fileInput.files.length) handleFile(fileInput.files[0]);
});

/**
 * Validates, extracts text from, and AI-parses an uploaded resume file.
 * Supports PDF (via pdf.js) and DOCX (via mammoth).
 * On success: merges parsed fields into `profileData`, repopulates the form,
 * and updates the upload zone to reflect the loaded file.
 *
 * @param {File} file - The File object supplied by the input or drop event.
 */
async function handleFile(file) {
  // Derive the file extension to decide which extractor to use
  const ext = file.name.split('.').pop().toLowerCase();
  if (!['pdf', 'docx'].includes(ext)) {
    setUploadStatus('Please upload a PDF or DOCX file.', 'error');
    return;
  }

  const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15 MB
  if (file.size > MAX_FILE_SIZE) {
    setUploadStatus('File is too large (max 15 MB). Please upload a smaller file.', 'error');
    return;
  }

  setUploadStatus('Extracting text from ' + file.name + '...', 'loading');

  try {
    let rawText;
    try {
      if (ext === 'pdf') {
        rawText = await extractPDF(file);
      } else {
        rawText = await extractDOCX(file);
      }
    } catch (parseErr) {
      // Map cryptic library errors to actionable user messages.
      setUploadStatus(humanizeParseError(ext, parseErr), 'error');
      return;
    }

    // A very short extraction usually means a scanned image PDF with no text layer.
    if (!rawText || rawText.trim().length < 20) {
      const msg = ext === 'pdf'
        ? 'This PDF appears to be a scanned image (no extractable text). Try saving it as a searchable PDF, or upload your resume as DOCX.'
        : 'Could not extract enough text from this DOCX. Try re-saving the file from Microsoft Word or Google Docs and upload again.';
      setUploadStatus(msg, 'error');
      return;
    }

    setUploadStatus('Parsing resume with AI... This may take a moment.', 'loading');

    // Hand off raw text to the background script which calls the configured AI provider
    const parsed = await sendMessage({ type: 'PARSE_RESUME', rawText });
    // Merge parsed fields into existing profileData while preserving any extra keys
    // (e.g. resumeFileName from a previous save) and stamp the new file name
    profileData = { ...profileData, ...parsed, resumeFileName: file.name, resumeFileType: ext };
    populateProfileForm();
    showResumeLoaded(file.name);
    setUploadStatus('Resume parsed successfully! Review and edit below.', 'success');
    markProfileDirty();

    // Store raw DOCX bytes for tailored resume generation (direct DOCX editing)
    if (ext === 'docx') {
      const ab = await file.arrayBuffer();
      const bytes = new Uint8Array(ab);
      // Convert to base64 in chunks to avoid call stack overflow on large files
      let binary = '';
      const chunkSize = 8192;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
      }
      const base64 = btoa(binary);
      await sendMessage({ type: 'SAVE_RAW_RESUME', rawResumeBase64: base64, fileType: ext });
    } else {
      await sendMessage({ type: 'SAVE_RAW_RESUME', rawResumeBase64: null, fileType: ext });
    }

    // Auto-fill Q&A answers from parsed resume data
    prefillQAFromProfile(profileData);
  } catch (err) {
    setUploadStatus('Error: ' + err.message, 'error');
  }
}

/**
 * Extracts plain text from a PDF file using pdf.js.
 * Iterates through every page and concatenates the text items, separated by
 * newlines between pages.
 *
 * @param {File} file - A File object whose content is a valid PDF.
 * @returns {Promise<string>} Concatenated text from all pages.
 */
async function extractPDF(file) {
  const arrayBuffer = await file.arrayBuffer();
  // Point pdf.js at the bundled worker script shipped with the extension
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let text = '';
  // pdf.js pages are 1-indexed
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    // Each item in the content stream has a `str` property; join with spaces
    text += content.items.map(item => item.str).join(' ') + '\n';
  }
  return text;
}

/**
 * Extracts plain text from a DOCX file using the mammoth library.
 *
 * @param {File} file - A File object whose content is a valid DOCX.
 * @returns {Promise<string>} Extracted raw text.
 */
async function extractDOCX(file) {
  const arrayBuffer = await file.arrayBuffer();
  // mammoth.extractRawText strips all formatting and returns plain text
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value;
}

/**
 * Maps cryptic pdf.js / mammoth errors to user-actionable messages.
 * If we don't recognize the error, fall back to the raw message so we still
 * surface something rather than swallowing it.
 */
function humanizeParseError(ext, err) {
  const raw = (err && err.message) || String(err || '');
  if (ext === 'pdf') {
    if (/password|encrypted/i.test(raw))      return 'This PDF is password-protected. Remove the password and upload again.';
    if (/InvalidPDF|missing.*PDF|Invalid PDF/i.test(raw)) return 'This file is not a valid PDF. If you renamed a different file to .pdf, please convert it properly first.';
    if (/worker/i.test(raw))                  return 'PDF parser failed to start. Reload the extension and try again.';
    return 'Could not read this PDF (' + raw + '). Try re-saving it or uploading as DOCX.';
  }
  if (ext === 'docx') {
    if (/Could not find file 'word\/document\.xml'|EndOfCentralDirectory|invalid.*zip/i.test(raw))
      return 'This DOCX appears corrupted. Try re-saving it from Microsoft Word or Google Docs and upload again.';
    if (/not.*docx|not a docx/i.test(raw))    return 'This file is not a valid DOCX. If you have a .doc, save it as .docx first.';
    return 'Could not read this DOCX (' + raw + '). Try re-saving the file and uploading again.';
  }
  return 'Could not read this file (' + raw + ').';
}

// ─── Profile form population ──────────────────────────────────────────────────

/**
 * Writes all fields from the in-memory `profileData` object into the HTML form.
 * Also triggers re-renders of all list sections (skills, certs, experience,
 * education, projects).
 */
function populateProfileForm() {
  document.getElementById('pName').value     = profileData.name     || '';
  document.getElementById('pEmail').value    = profileData.email    || '';
  document.getElementById('pPhone').value    = profileData.phone    || '';
  document.getElementById('pLocation').value = profileData.location || '';
  document.getElementById('pLinkedin').value = profileData.linkedin || '';
  document.getElementById('pWebsite').value  = profileData.website  || '';
  document.getElementById('pSummary').value  = profileData.summary  || '';

  renderSkills();
  renderCerts();
  renderExperience();
  renderEducation();
  renderProjects();
  // Advice strips are placed after the rows exist — and re-placed on every re-render, because a new
  // experience row or a removed one changes which advice belongs where.
  if (typeof renderAdvice === 'function') renderAdvice();
  // The review checklist is derived from the entries on screen, so it is redrawn with them.
  if (typeof renderSlotState === 'function') renderSlotState();
  if (typeof renderMissingSkills === 'function') renderMissingSkills();
  // The saved text was written into the boxes by code, which fires no `input` — so the summary kept the
  // height it had while empty until something else touched it. Fit every box now that it holds text.
  if (typeof refitTextareas === 'function') refitTextareas();
}

// ─── Dirty tracking for personal info fields ─────────────────────────────────
['pName', 'pEmail', 'pPhone', 'pLocation', 'pLinkedin', 'pWebsite', 'pSummary'].forEach(id => {
  document.getElementById(id).addEventListener('input', markProfileDirty);
});

// ─── Skills ───────────────────────────────────────────────────────────────────

/**
 * Clears and re-renders the skills tag list from `profileData.skills`.
 * Each tag contains an inline remove button whose click handler splices the
 * corresponding index from the array and triggers a re-render.
 */
function renderSkills() {
  const container = document.getElementById('skillsContainer');
  container.innerHTML = '';
  (profileData.skills || []).forEach((skill, i) => {
    const tag = document.createElement('span');
    tag.className = 'skill-tag';
    // Embed the array index in a data attribute so the remove handler knows what to splice
    tag.innerHTML = `${escapeHTML(skill)} <span class="remove" data-idx="${i}">&times;</span>`;
    container.appendChild(tag);
  });
  // Wire remove buttons after all tags exist in the DOM
  container.querySelectorAll('.remove').forEach(btn => {
    btn.addEventListener('click', () => {
      profileData.skills.splice(parseInt(btn.dataset.idx), 1);
      renderSkills();
      markProfileDirty();
    });
  });
}

/**
 * Reads the skill input field, deduplicates against the existing list,
 * pushes a new entry, and re-renders the tag list.
 */
function addSkill() {
  const input = document.getElementById('skillInput');
  const val   = input.value.trim();
  if (!val) return;
  // Guard against undefined array in case profileData was freshly created
  if (!profileData.skills) profileData.skills = [];
  if (!profileData.skills.includes(val)) {
    profileData.skills.push(val);
    renderSkills();
    markProfileDirty();
  }
  input.value = '';
}

document.getElementById('addSkillBtn').addEventListener('click', addSkill);
// Allow Enter key in the skill input to trigger the same add action
document.getElementById('skillInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); addSkill(); }
});

// ─── Certifications ───────────────────────────────────────────────────────────

/**
 * Clears and re-renders the certifications tag list from `profileData.certifications`.
 * Follows the same pattern as renderSkills: tags with inline remove buttons.
 */
function renderCerts() {
  const container = document.getElementById('certsContainer');
  container.innerHTML = '';
  (profileData.certifications || []).forEach((cert, i) => {
    const tag = document.createElement('span');
    tag.className = 'skill-tag';
    tag.innerHTML = `${escapeHTML(cert)} <span class="remove" data-idx="${i}">&times;</span>`;
    container.appendChild(tag);
  });
  container.querySelectorAll('.remove').forEach(btn => {
    btn.addEventListener('click', () => {
      profileData.certifications.splice(parseInt(btn.dataset.idx), 1);
      renderCerts();
      markProfileDirty();
    });
  });
}

/**
 * Reads the certification input, deduplicates, and appends to the list.
 */
function addCert() {
  const input = document.getElementById('certInput');
  const val   = input.value.trim();
  if (!val) return;
  if (!profileData.certifications) profileData.certifications = [];
  if (!profileData.certifications.includes(val)) {
    profileData.certifications.push(val);
    renderCerts();
    markProfileDirty();
  }
  input.value = '';
}

document.getElementById('addCertBtn').addEventListener('click', addCert);
document.getElementById('certInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); addCert(); }
});

// ─── Experience ───────────────────────────────────────────────────────────────

/**
 * Clears and re-renders all experience entries from `profileData.experience`.
 */

// ─── AI rewrite (summary, experience and project descriptions) ───────────────

/** Returns the stored rewrite state for one field key, if any. */
function rewriteMetaFor(key) {
  return profileData.rewriteMeta ? profileData.rewriteMeta[key] : undefined;
}

/**
 * Attaches the rewrite controls to one textarea.
 *
 * The rules the product asks for are enforced here, not by convention:
 *   - the rewrite is produced from the ORIGINAL text, never from a previous rewrite
 *     (JMRewrite.rewriteSource), so repeated rewrites do not drift;
 *   - the original is kept until the user explicitly replaces it, which asks first;
 *   - the user can flip between original and latest at any time, and compare them.
 *
 * @param {HTMLTextAreaElement} textarea
 * @param {string} key        storage key inside profileData.rewriteMeta
 * @param {string} kind       'summary' | 'experience' | 'project'
 * @param {Function} getContext  returns { role, company, dates, name } for the prompt
 * @param {Function} applyText   writes the chosen text back into profileData
 */
function attachRewriteBar(textarea, key, kind, getContext, applyText, getAdvice) {
  if (!textarea) return;
  const bar = document.createElement('div');
  bar.className = 'rewrite-bar';
  bar.innerHTML = `
    <input type="text" class="rw-prompt" placeholder="How should AI rewrite this? e.g. shorter, more formal, quantified">
    <button class="btn btn-secondary btn-sm rw-run" type="button">Rewrite with AI</button>
    <label class="rw-use-rec" style="display:none">
      <input type="checkbox" class="rw-use-rec-box"> Use recommendation
    </label>
    <button class="btn btn-sm rw-toggle" type="button" style="display:none"></button>
    <button class="btn btn-sm rw-compare" type="button" style="display:none">Compare</button>
    <button class="btn btn-sm rw-overwrite" type="button" style="display:none">Use current as original</button>
    <span class="rw-status"></span>`;
  const panel = document.createElement('div');
  panel.className = 'rw-compare-panel';
  panel.style.display = 'none';
  textarea.insertAdjacentElement('afterend', bar);
  bar.insertAdjacentElement('afterend', panel);

  const promptEl = bar.querySelector('.rw-prompt');
  const runBtn = bar.querySelector('.rw-run');
  const useRecWrap = bar.querySelector('.rw-use-rec');
  const useRecBox = bar.querySelector('.rw-use-rec-box');
  const toggleBtn = bar.querySelector('.rw-toggle');
  const compareBtn = bar.querySelector('.rw-compare');
  const overwriteBtn = bar.querySelector('.rw-overwrite');
  const statusEl = bar.querySelector('.rw-status');

  /**
   * The recommendation this box may be rewritten from, or '' when there is none.
   *
   * It is offered as a checkbox rather than run automatically: the user asked to be able to ask for
   * the recommendation AND to keep the free-text path, and a checkbox that says which of the two is
   * about to happen is the smallest way to say it.
   */
  const adviceNow = () => {
    const got = typeof getAdvice === 'function' ? getAdvice() : '';
    // A recommendation is an object now (its sentence, the gap it answers and the evidence it builds
    // on); the bar only needs the sentence, so unwrap here rather than at five call sites.
    return String((got && typeof got === 'object' ? got.advice : got) || '');
  };

  /** Set (or clear) the advice this bar can use; called again when an analysis arrives. */
  bar.setAdvice = advice => {
    const text = String(advice || '');
    bar.dataset.advice = text;
    useRecWrap.style.display = text ? '' : 'none';
    if (!text) useRecBox.checked = false;
  };
  bar.setAdvice(adviceNow());

  const setStatus = (message, extra) => {
    statusEl.textContent = message || '';
    statusEl.className = 'rw-status' + (extra ? ` ${extra}` : '');
  };

  function refresh() {
    const entry = rewriteMetaFor(key);
    const hasEntry = !!(entry && (entry.original || entry.latest));
    toggleBtn.style.display = hasEntry ? '' : 'none';
    compareBtn.style.display = hasEntry ? '' : 'none';
    overwriteBtn.style.display = hasEntry ? '' : 'none';
    toggleBtn.textContent = entry && entry.view === 'original' ? 'Show AI version' : 'Show original';
    if (entry && entry.prompt && !promptEl.value) promptEl.value = entry.prompt;
  }

  runBtn.addEventListener('click', async () => {
    const entry = rewriteMetaFor(key);
    const source = JMRewrite.rewriteSource(entry, textarea.value);
    if (!source.trim()) {
      setStatus('Nothing to rewrite yet — write something first.', 'error');
      return;
    }
    const typed = promptEl.value.trim();
    const advice = useRecBox.checked ? String(bar.dataset.advice || '') : '';
    // The recommendation is an instruction like any other, so it travels the same path — and a typed
    // instruction is not thrown away when both exist; it is added to the recommendation.
    const instruction = advice && typed
      ? `${advice} Also, ${typed.charAt(0).toLowerCase()}${typed.slice(1)}`
      : advice || typed;
    runBtn.disabled = true;
    setStatus(advice ? 'Working… rewriting from the original, using the recommendation' : 'Working… rewriting from the original', 'working');
    try {
      const result = await sendMessage({
        type: 'REWRITE_TEXT',
        kind,
        original: source,
        instruction,
        context: getContext(),
      });
      const text = (result || '').trim();
      if (!text) throw new Error('the AI returned an empty rewrite');
      if (!profileData.rewriteMeta) profileData.rewriteMeta = {};
      profileData.rewriteMeta[key] = JMRewrite.applyRewrite({ original: source }, text, instruction, new Date());
      textarea.value = text;
      applyText(text);
      fitTextarea(textarea); // written by code, so nothing else will refit it
      markProfileDirty();
      setStatus('Rewritten — showing the latest version.');
      refresh();
    } catch (e) {
      setStatus(`Rewrite failed: ${e.message}`, 'error');
    } finally {
      runBtn.disabled = false;
    }
  });

  toggleBtn.addEventListener('click', () => {
    const entry = rewriteMetaFor(key);
    if (!entry) return;
    if (!profileData.rewriteMeta) profileData.rewriteMeta = {};
    profileData.rewriteMeta[key] = JMRewrite.toggleView(entry);
    const text = JMRewrite.visibleText(profileData.rewriteMeta[key], textarea.value);
    textarea.value = text;
    applyText(text);
    fitTextarea(textarea); // written by code, so nothing else will refit it
    markProfileDirty();
    setStatus(profileData.rewriteMeta[key].view === 'original' ? 'Showing the original.' : 'Showing the AI version.');
    refresh();
  });

  compareBtn.addEventListener('click', () => {
    const entry = rewriteMetaFor(key);
    if (!entry) return;
    if (panel.style.display === 'none') {
      panel.innerHTML = `
        <div><h5>Original</h5><pre>${escapeHTML(entry.original || '')}</pre></div>
        <div><h5>Latest rewrite</h5><pre>${escapeHTML(entry.latest || '')}</pre></div>`;
      panel.style.display = 'grid';
    } else {
      panel.style.display = 'none';
    }
  });

  overwriteBtn.addEventListener('click', () => {
    const entry = rewriteMetaFor(key);
    if (!entry) return;
    const confirmed = confirm(
      'Replace the ORIGINAL with the text currently in the box? The original will be lost, and future rewrites ' +
        'will start from this text instead.',
    );
    if (!confirmed) return;
    if (!profileData.rewriteMeta) profileData.rewriteMeta = {};
    profileData.rewriteMeta[key] = JMRewrite.overwriteOriginal(entry, textarea.value, new Date());
    markProfileDirty();
    setStatus('Original replaced with the current text.');
    refresh();
  });

  refresh();
}

/**
 * One experience entry's skill tag line: the skills the generated CV will name for that role.
 *
 * Two kinds of chip, deliberately different. A solid chip is in the line and clicking it removes the
 * skill. A dashed chip is what the job analysis proposes for this entry, and only becomes solid when
 * the user ticks it — so the CV repeats what the person asserted, never what a model inferred.
 */
function renderSkillLine(host, exp, index) {
  const B = builder();
  host.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'skill-line';
  const label = document.createElement('label');
  label.textContent = 'Skill tag line';
  wrap.appendChild(label);

  const chips = document.createElement('div');
  chips.className = 'skill-chips';
  const current = B ? B.skillList(exp.skills) : [];

  current.forEach(skill => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'skill-chip';
    chip.title = `Remove ${skill} from this tag line`;
    chip.append(document.createTextNode(skill));
    const cross = document.createElement('span');
    cross.className = 'skill-x';
    cross.textContent = '\u00d7';
    chip.appendChild(cross);
    chip.addEventListener('click', () => changeSkill(index, skill, false));
    chips.appendChild(chip);
  });

  const suggestions = B && lastAnalysis ? B.suggestionsFor(lastAnalysis, index) : [];
  suggestions.forEach(skill => {
    const inLine = current.some(item => item.toLowerCase() === skill.toLowerCase());
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'skill-chip suggested' + (inLine ? ' on' : '');
    chip.textContent = (inLine ? '\u2713 ' : '+ ') + skill;
    chip.title = inLine ? 'Remove from the tag line' : 'Add this job\u2019s skill to the tag line';
    chip.addEventListener('click', () => changeSkill(index, skill, !inLine));
    chips.appendChild(chip);
  });
  wrap.appendChild(chips);

  const addRow = document.createElement('div');
  addRow.className = 'skill-add';
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Add a skill\u2026';
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'btn btn-secondary btn-sm';
  add.textContent = 'Add';
  const commit = () => {
    const value = input.value.trim();
    if (!value) return;
    input.value = '';
    changeSkill(index, value, true);
  };
  add.addEventListener('click', commit);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    }
  });
  addRow.append(input, add);
  wrap.appendChild(addRow);
  host.appendChild(wrap);
}

/**
 * Add or remove one skill on one entry, and remember an objection when it was the job's suggestion.
 *
 * Only a skill the analysis proposed can become a "rejected" entry: removing something the user typed
 * themselves is not an objection to the model — the model never proposed it.
 */
function changeSkill(index, skill, on) {
  const B = builder();
  if (!B || activeSlot === DEFAULT_SLOT_INDEX) return;
  const suggestion = lastAnalysis ? B.suggestionsFor(lastAnalysis, index) : [];
  const wasProposed = suggestion.some(item => item.toLowerCase() === String(skill).toLowerCase());

  profileData = B.withSkill(profileData, index, skill, on);

  if (wasProposed) {
    const entry = slotMeta[activeSlot] || {};
    slotMeta[activeSlot] = { ...entry, rejected: B.rejectedAfter(entry.rejected, skill, !on) };
    void saveSlotMeta();
  }

  markProfileDirty();
  renderExperience();
  renderMissingSkills();
  renderReviewGate();
  showToast(on ? `Added ${skill}.` : `Removed ${skill}.`, 'good');
}

/**
 * The advert's asks that the resume does not evidence, with a target picker.
 *
 * A missing skill enters the CV only by the user's act, and it enters as their own claim — the one
 * place where the extension is allowed to write down something no analysis proved.
 */
function renderMissingSkills() {
  const card = document.getElementById('missingCard');
  const chips = document.getElementById('missingChips');
  const select = document.getElementById('missingAssignTarget');
  const intro = document.getElementById('missingIntro');
  if (!card || !chips || !select) return;
  const B = builder();
  const missing = (lastAnalysis && Array.isArray(lastAnalysis.missingSkills)) ? lastAnalysis.missingSkills : [];
  const hasEntries = (profileData.experience || []).length > 0;
  if (!B || !missing.length || !hasEntries || activeSlot === DEFAULT_SLOT_INDEX) {
    card.style.display = 'none';
    return;
  }

  const inAnyLine = skill => (profileData.experience || []).some(exp =>
    (Array.isArray(exp.skills) ? exp.skills : []).some(item => String(item).toLowerCase() === String(skill).toLowerCase()));
  const remaining = missing.filter(skill => !inAnyLine(skill));

  card.style.display = '';
  if (intro) {
    intro.textContent = remaining.length
      ? 'Skills the advert asks for that your resume does not show. Adding one is your own claim about your experience — the analysis does not make it for you.'
      : 'Every skill this advert named that was missing is now in a tag line.';
  }

  const previous = select.value;
  select.innerHTML = '';
  (profileData.experience || []).forEach((exp, i) => {
    const option = document.createElement('option');
    option.value = String(i);
    option.textContent = `Experience #${i + 1}${exp.title ? ' \u2014 ' + exp.title : ''}`;
    select.appendChild(option);
  });
  if (previous && select.querySelector(`option[value="${previous}"]`)) select.value = previous;

  chips.innerHTML = '';
  remaining.forEach(skill => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'skill-chip suggested';
    chip.textContent = '+ ' + skill;
    chip.title = 'Add this to the selected experience as your own claim';
    chip.addEventListener('click', () => {
      const target = Number(select.value);
      if (!Number.isInteger(target)) return;
      changeSkill(target, skill, true);
    });
    chips.appendChild(chip);
  });
}

function renderExperience() {
  const list = document.getElementById('experienceList');
  list.innerHTML = '';
  (profileData.experience || []).forEach((exp, i) => {
    list.appendChild(createExperienceEntry(exp, i));
  });
}

/**
 * Creates a single editable experience card as a DOM element.
 * Input/textarea changes are immediately mirrored back to `profileData.experience[idx]`
 * via the `data-field` attribute, so no additional "collect form" step is needed on save.
 *
 * @param {Object} exp - Experience object: { title, company, dates, description }.
 * @param {number} idx - Array index within profileData.experience (used for removal and live sync).
 * @returns {HTMLDivElement} The fully wired card element.
 */
function createExperienceEntry(exp, idx) {
  const div = document.createElement('div');
  div.className = 'entry';
  div.innerHTML = `
    <div class="entry-header">
      <h4>Experience #${idx + 1}</h4>
      <button class="btn btn-danger btn-sm remove-entry" data-idx="${idx}">Remove</button>
    </div>
    <div class="form-row">
      <div><label>Job Title</label><input type="text" data-field="title" value="${escapeAttr(exp.title || '')}"></div>
      <div><label>Company</label><input type="text" data-field="company" value="${escapeAttr(exp.company || '')}"></div>
    </div>
    <label>Dates</label><input type="text" data-field="dates" value="${escapeAttr(exp.dates || '')}">
    <label>Description</label><textarea data-field="description" rows="3">${escapeHTML(exp.description || '')}</textarea>
  `;
  // Stable id so rewrite state survives re-renders and entry reordering
  if (!exp._uid) exp._uid = 'e' + Math.random().toString(36).slice(2, 9);
  // What the CV does with this entry: shown, hidden, or moved to EARLIER ROLES.
  const flags = document.createElement('div');
  flags.className = 'entry-flags';
  const showLabel = document.createElement('label');
  showLabel.className = 'entry-flag';
  const showBox = document.createElement('input');
  showBox.type = 'checkbox';
  showBox.checked = exp.visible !== false;
  showBox.addEventListener('change', () => {
    profileData.experience[idx].visible = showBox.checked;
    markProfileDirty();
    showToast(showBox.checked ? 'This role will appear in the CV.' : 'This role will not appear in the CV.', 'info');
  });
  showLabel.append(showBox, document.createTextNode('Show in CV'));

  const earlyLabel = document.createElement('label');
  earlyLabel.className = 'entry-flag';
  const earlyBox = document.createElement('input');
  earlyBox.type = 'checkbox';
  earlyBox.checked = exp.early === true;
  earlyBox.addEventListener('change', () => {
    profileData.experience[idx].early = earlyBox.checked;
    markProfileDirty();
    showToast(earlyBox.checked
      ? 'This role moves to EARLIER ROLES — one line, dates and employer.'
      : 'This role returns to the main experience list.', 'info');
  });
  earlyLabel.append(earlyBox, document.createTextNode('Early role (one line)'));

  flags.append(showLabel, earlyLabel);
  div.appendChild(flags);

  // The tag line under the description: what the generated CV will say this role used.
  const skillHost = document.createElement('div');
  div.appendChild(skillHost);
  renderSkillLine(skillHost, exp, idx);

  attachRewriteBar(
    div.querySelector('textarea[data-field="description"]'),
    `experience:${exp._uid}`,
    'experience',
    () => ({ role: exp.title || '', company: exp.company || '', dates: exp.dates || '' }),
    text => { profileData.experience[idx].description = text; },
    // Advice from the last analysed job, when it names this experience — empty otherwise, which is
    // what hides the "Use recommendation" checkbox on the boxes the advice is not about.
    () => firstAdvice(adviceForExperience(exp, idx)),
  );

  // Remove button: splice this entry and re-render the entire list (indices shift)
  div.querySelector('.remove-entry').addEventListener('click', () => {
    profileData.experience.splice(idx, 1);
    renderExperience();
    markProfileDirty();
  });
  // Sync edits back to state — each field uses data-field to identify which key to update
  div.querySelectorAll('input, textarea').forEach(input => {
    input.addEventListener('input', () => {
      profileData.experience[idx][input.dataset.field] = input.value;
      markProfileDirty();
    });
  });
  return div;
}

// Add a blank experience entry when the user clicks the button
document.getElementById('addExpBtn').addEventListener('click', () => {
  if (!profileData.experience) profileData.experience = [];
  profileData.experience.push({ title: '', company: '', dates: '', description: '' });
  renderExperience();
  markProfileDirty();
});

// ─── Education ────────────────────────────────────────────────────────────────

/**
 * Clears and re-renders all education entries from `profileData.education`.
 */
function renderEducation() {
  const list = document.getElementById('educationList');
  list.innerHTML = '';
  (profileData.education || []).forEach((edu, i) => {
    list.appendChild(createEducationEntry(edu, i));
  });
}

/**
 * Creates a single editable education card.
 * Live-syncs changes back to `profileData.education[idx]` via data-field attributes.
 *
 * @param {Object} edu - Education object: { degree, school, dates, details }.
 * @param {number} idx - Array index within profileData.education.
 * @returns {HTMLDivElement} Fully wired card element.
 */
function createEducationEntry(edu, idx) {
  const div = document.createElement('div');
  div.className = 'entry';
  div.innerHTML = `
    <div class="entry-header">
      <h4>Education #${idx + 1}</h4>
      <button class="btn btn-danger btn-sm remove-entry" data-idx="${idx}">Remove</button>
    </div>
    <div class="form-row">
      <div><label>Degree</label><input type="text" data-field="degree" value="${escapeAttr(edu.degree || '')}"></div>
      <div><label>School</label><input type="text" data-field="school" value="${escapeAttr(edu.school || '')}"></div>
    </div>
    <label>Dates</label><input type="text" data-field="dates" value="${escapeAttr(edu.dates || '')}">
    <label>Details</label><textarea data-field="details" rows="2">${escapeHTML(edu.details || '')}</textarea>
  `;
  div.querySelector('.remove-entry').addEventListener('click', () => {
    profileData.education.splice(idx, 1);
    renderEducation();
    markProfileDirty();
  });
  div.querySelectorAll('input, textarea').forEach(input => {
    input.addEventListener('input', () => {
      profileData.education[idx][input.dataset.field] = input.value;
      markProfileDirty();
    });
  });
  return div;
}

document.getElementById('addEduBtn').addEventListener('click', () => {
  if (!profileData.education) profileData.education = [];
  profileData.education.push({ degree: '', school: '', dates: '', details: '' });
  renderEducation();
  markProfileDirty();
});

// ─── Projects ─────────────────────────────────────────────────────────────────

/**
 * Clears and re-renders all project entries from `profileData.projects`.
 */
function renderProjects() {
  const list = document.getElementById('projectsList');
  list.innerHTML = '';
  (profileData.projects || []).forEach((proj, i) => {
    list.appendChild(createProjectEntry(proj, i));
  });
}

/**
 * Creates a single editable project card.
 * The 'technologies' field is stored as an array but displayed as a
 * comma-separated string; the input handler splits it back on save.
 *
 * @param {Object} proj - Project object: { name, description, technologies: string[] }.
 * @param {number} idx  - Array index within profileData.projects.
 * @returns {HTMLDivElement} Fully wired card element.
 */
function createProjectEntry(proj, idx) {
  const div = document.createElement('div');
  div.className = 'entry';
  div.innerHTML = `
    <div class="entry-header">
      <h4>Project #${idx + 1}</h4>
      <button class="btn btn-danger btn-sm remove-entry" data-idx="${idx}">Remove</button>
    </div>
    <label>Project Name</label>
    <input type="text" data-field="name" value="${escapeAttr(proj.name || '')}">
    <label>Description</label>
    <textarea data-field="description" rows="2">${escapeHTML(proj.description || '')}</textarea>
    <label>Technologies (comma-separated)</label>
    <input type="text" data-field="technologies" value="${escapeAttr((proj.technologies || []).join(', '))}">
  `;
  if (!proj._uid) proj._uid = 'p' + Math.random().toString(36).slice(2, 9);
  attachRewriteBar(
    div.querySelector('textarea[data-field="description"]'),
    `project:${proj._uid}`,
    'project',
    () => ({ name: proj.name || '' }),
    text => { profileData.projects[idx].description = text; },
  );

  div.querySelector('.remove-entry').addEventListener('click', () => {
    profileData.projects.splice(idx, 1);
    renderProjects();
    markProfileDirty();
  });
  div.querySelectorAll('input, textarea').forEach(input => {
    input.addEventListener('input', () => {
      const field = input.dataset.field;
      if (field === 'technologies') {
        // Convert the comma-separated display string back to an array, stripping blanks
        profileData.projects[idx][field] = input.value.split(',').map(s => s.trim()).filter(Boolean);
      } else {
        profileData.projects[idx][field] = input.value;
      }
      markProfileDirty();
    });
  });
  return div;
}

document.getElementById('addProjBtn').addEventListener('click', () => {
  if (!profileData.projects) profileData.projects = [];
  profileData.projects.push({ name: '', description: '', technologies: [] });
  renderProjects();
  markProfileDirty();
});

// ─── Save profile ─────────────────────────────────────────────────────────────

/**
 * Save-profile button handler.
 * 1. Reads the plain-text fields from the form into `profileData` (list fields
 *    are already kept in sync by their individual input listeners).
 * 2. Persists via the background (SAVE_PROFILE message).
 * 3. Deep-copies the updated profile into the active slot and writes
 *    profileSlots back to chrome.storage.local so slot state stays consistent.
 */
document.getElementById('saveProfileBtn').addEventListener('click', async () => {
  // Sync the plain text fields that are not live-updated by sub-component listeners
  profileData.name     = document.getElementById('pName').value.trim();
  profileData.email    = document.getElementById('pEmail').value.trim();
  profileData.phone    = document.getElementById('pPhone').value.trim();
  profileData.location = document.getElementById('pLocation').value.trim();
  profileData.linkedin = document.getElementById('pLinkedin').value.trim();
  profileData.website  = document.getElementById('pWebsite').value.trim();
  profileData.summary  = document.getElementById('pSummary').value.trim();

  // ── Basic validation (only if fields are filled in) ──
  if (profileData.email && (!/[@]/.test(profileData.email) || !/[.]/.test(profileData.email))) {
    showToast('Please enter a valid email address', 'error');
    return;
  }
  if (profileData.phone && (profileData.phone.replace(/\D/g, '').length < 10)) {
    showToast('Please enter a valid phone number', 'error');
    return;
  }

  try {
    await sendMessage({ type: 'SAVE_PROFILE', profile: profileData });
    // Deep-copy into the active slot so the slot array always reflects the latest save
    profileSlots[activeSlot] = JSON.parse(JSON.stringify(profileData));
    await chrome.storage.local.set({ profileSlots });
    updateSlotButtons();
    markProfileClean();
    showToast('Profile saved!', 'good');
  } catch (err) {
    showToast('Error saving: ' + err.message, 'error');
  }
});

// ─── Q&A rendering ────────────────────────────────────────────────────────────

/**
 * Clears and re-renders the entire Q&A list from the `qaList` array.
 *
 * Rendering rules per entry type:
 *   - 'custom' (no category or category === 'custom'): editable question label +
 *     textarea answer — the user owns both fields.
 *   - 'dropdown': fixed question label + <select> populated from entry.options.
 *   - 'short': fixed question label + single-line <input>.
 *   - 'text' (fallback): fixed question label + multi-line <textarea>.
 *
 * Compact display (qa-compact class) is applied to 'short' and 'dropdown' entries
 * that belong to a built-in category, keeping the list visually dense.
 *
 * Applies the active category filter (`activeQAFilter`) to hide irrelevant entries.
 */
function renderQA() {
  const list = document.getElementById('qaList');
  list.innerHTML = '';

  // Show current count near the Q&A section header
  const countEl = document.getElementById('qaCount');
  if (countEl) countEl.textContent = `${qaList.length} / 200`;

  // Only show the category filter toolbar if at least one entry has a category
  const hasCategorized = qaList.some(q => q.category);
  const filterEl = document.getElementById('qaCategoryFilter');
  if (filterEl) filterEl.style.display = hasCategorized ? 'block' : 'none';

  // Once the list is large enough the "Load common questions" button is no longer useful
  const loadBtn = document.getElementById('loadDefaultQABtn');
  if (loadBtn && qaList.length >= 10) loadBtn.style.display = 'none';

  // Human-readable labels for each category slug used in badge rendering
  const categoryLabels = {
    'personal':     'Personal',
    'work-auth':    'Work Auth',
    'availability': 'Availability',
    'salary':       'Salary',
    'background':   'Background',
    'relocation':   'Relocation',
    'referral':     'Referral',
    'demographics': 'Demographics',
    'general':      'General',
    'custom':       'Custom'
  };

  let visibleCount = 0;
  qaList.forEach((qa, i) => {
    // Treat entries without a category as 'custom' for filter matching
    const cat = qa.category || 'custom';
    // Skip entries that don't match the active filter (unless filter is 'all')
    if (activeQAFilter !== 'all' && cat !== activeQAFilter) return;

    // Conditional questions: render only when the question they depend on holds one
    // of the listed answers (Ireland's County / Town / Eircode hang off Country).
    if (qa.showWhen) {
      const dependency = qaList.find(q => q.question === qa.showWhen.question);
      const value = ((dependency && dependency.answer) || '').trim();
      const allowed = Array.isArray(qa.showWhen.equals) ? qa.showWhen.equals : [qa.showWhen.equals];
      if (!allowed.includes(value)) return;
    }

    visibleCount++;

    const qType = qa.type || 'text';
    // An entry is "custom" if it has no category or its category is literally 'custom'
    const isCustom  = !qa.category || qa.category === 'custom';
    // Compact layout is used for brief built-in questions to reduce vertical space
    const isCompact = (qType === 'short' || qType === 'dropdown') && !isCustom;

    const div = document.createElement('div');
    div.className = 'qa-entry' + (isCompact ? ' qa-compact' : '');

    // Build the coloured category badge HTML (empty string if no category)
    const badge = qa.category
      ? `<span class="qa-category-badge qa-cat-${cat}">${categoryLabels[cat] || cat}</span>`
      : '';

    if (isCustom) {
      // Custom entries: both the question text and the answer are user-editable
      div.innerHTML = `
        <div class="qa-compact-header">
          <label>Q&A #${i + 1}${badge}</label>
          <button class="btn btn-danger btn-sm remove-qa" data-idx="${i}">&times;</button>
        </div>
        <input type="text" data-field="question" value="${escapeAttr(qa.question || '')}" placeholder="Enter your question...">
        <textarea data-field="answer" rows="2" placeholder="Your answer...">${escapeHTML(qa.answer || '')}</textarea>
      `;
    } else if (qType === 'dropdown') {
      // Dropdown: question is fixed, answer is chosen from a <select>
      const optionsHTML = (qa.options || []).map(opt =>
        `<option value="${escapeAttr(opt)}"${qa.answer === opt ? ' selected' : ''}>${escapeHTML(opt || '-- Select --')}</option>`
      ).join('');
      div.innerHTML = `
        <div class="qa-compact-header">
          <label>${escapeHTML(qa.question)}${badge}</label>
          <button class="btn btn-danger btn-sm remove-qa" data-idx="${i}">&times;</button>
        </div>
        <select data-field="answer">${optionsHTML}</select>
      `;
    } else if (qType === 'short') {
      // Short text: single-line input for brief answers (name, salary, dates, etc.)
      div.innerHTML = `
        <div class="qa-compact-header">
          <label>${escapeHTML(qa.question)}${badge}</label>
          <button class="btn btn-danger btn-sm remove-qa" data-idx="${i}">&times;</button>
        </div>
        <input type="text" data-field="answer" value="${escapeAttr(qa.answer || '')}" placeholder="Enter...">
      `;
    } else {
      // Textarea (type === 'text'): multi-line input for longer free-text answers
      div.innerHTML = `
        <div class="qa-compact-header">
          <label>${escapeHTML(qa.question)}${badge}</label>
          <button class="btn btn-danger btn-sm remove-qa" data-idx="${i}">&times;</button>
        </div>
        <textarea data-field="answer" rows="2" placeholder="Your answer...">${escapeHTML(qa.answer || '')}</textarea>
      `;
    }

    // Remove: splice from qaList and re-render (all indices above i shift down by 1)
    div.querySelector('.remove-qa').addEventListener('click', () => {
      const removed = qaList[i];
      qaList.splice(i, 1);
      // Removing a built-in question is a deliberate choice: remember it, so the
      // migration that adds new defaults does not put this one back on next load.
      const isBuiltIn = removed && DEFAULT_QA_QUESTIONS.some(d => d.question === removed.question);
      if (isBuiltIn) {
        chrome.storage.local.get('qaDismissedDefaults').then(({ qaDismissedDefaults = [] }) => {
          if (!qaDismissedDefaults.includes(removed.question)) {
            return chrome.storage.local.set({
              qaDismissedDefaults: qaDismissedDefaults.concat([removed.question]),
            });
          }
          return undefined;
        }).catch(() => {});
      }
      renderQA();
    });

    // Live-sync: mirror every field change back to qaList[i] immediately
    // SELECTs fire 'change'; inputs and textareas fire 'input'
    div.querySelectorAll('input, textarea, select').forEach(el => {
      const evt = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        qaList[i][el.dataset.field] = el.value;
        // Country drives which conditional questions exist, so a change there has
        // to re-render: picking Ireland is what makes County / Town / Eircode appear.
        if (qa.question === 'Country') renderQA();
      });
    });

    list.appendChild(div);
  });

  // Friendly empty-state message when a filter yields no results
  if (visibleCount === 0 && activeQAFilter !== 'all') {
    list.innerHTML = '<p style="text-align:center;color:#94a3b8;padding:20px;">No questions in this category.</p>';
  }
}

// ─── DEFAULT_QA_QUESTIONS categories ─────────────────────────────────────────
// The US states list is used by the 'State / Province' dropdown option set.

/**
 * Abbreviated two-letter codes for all US states and DC.
 * Used as the option values for the "State / Province" dropdown question.
 * @type {string[]}
 */
/**
 * Auto-fills Q&A answers from parsed resume profile data.
 * Only fills answers that are currently empty — never overwrites user edits.
 * Maps profile fields to matching Q&A questions by question text.
 *
 * @param {Object} profile - The parsed resume profile object.
 */
function prefillQAFromProfile(profile) {
  if (!profile || qaList.length === 0) return;

  // Split full name into first/last
  const nameParts = (profile.name || '').trim().split(/\s+/);
  const firstName = nameParts[0] || '';
  const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : '';

  // Parse location: try "City, State ZIP" or "City, State" patterns
  const loc = (profile.location || '').trim();
  let city = '', state = '', zip = '';
  const locMatch = loc.match(/^([^,]+),?\s*([A-Z]{2})?\s*(\d{5})?/i);
  if (locMatch) {
    city = (locMatch[1] || '').trim();
    state = (locMatch[2] || '').toUpperCase();
    zip = locMatch[3] || '';
  } else {
    city = loc; // fallback: use full location as city
  }

  // Get current job title and company from most recent experience
  let currentTitle = '', currentCompany = '';
  if (Array.isArray(profile.experience) && profile.experience.length > 0) {
    currentTitle = profile.experience[0].title || '';
    currentCompany = profile.experience[0].company || '';
  }

  // Get highest education level
  let educationLevel = '';
  if (Array.isArray(profile.education) && profile.education.length > 0) {
    const deg = (profile.education[0].degree || '').toLowerCase();
    if (deg.includes('doctor') || deg.includes('phd') || deg.includes('edd')) educationLevel = 'Doctorate (PhD/EdD)';
    else if (deg.includes('master') || deg.includes('mba') || deg.includes('m.s') || deg.includes('m.a')) educationLevel = "Master's Degree (MA/MS/MBA)";
    else if (deg.includes('bachelor') || deg.includes('b.s') || deg.includes('b.a') || deg.includes('b.e')) educationLevel = "Bachelor's Degree (BA/BS)";
    else if (deg.includes('associate')) educationLevel = "Associate's Degree";
  }

  // Get certifications as comma-separated string
  const certs = (profile.certifications || []).join(', ');

  // Map of Q&A question text (lowercased) → value to fill
  const mappings = {
    'first name': firstName,
    'last name': lastName,
    'email address': profile.email || '',
    'phone number': profile.phone || '',
    'city': city,
    'zip / postal code': zip,
    'current job title': currentTitle,
    'current employer / company': currentCompany,
    'linkedin profile url': profile.linkedin || '',
    'portfolio / personal website url': profile.website || '',
    'github profile url': profile.github || '',
    'relevant certifications or professional licenses': certs,
  };

  // Add state mapping only if we found a valid state abbreviation
  if (state) mappings['state / province'] = state;
  // Add education level only if we identified it
  if (educationLevel) mappings['highest level of education completed'] = educationLevel;

  let filled = 0;
  qaList.forEach(qa => {
    const key = qa.question.toLowerCase().trim();
    if (mappings[key] && !qa.answer) {
      qa.answer = mappings[key];
      filled++;
    }
  });

  if (filled > 0) {
    renderQA();
    showToast(`Auto-filled ${filled} Q&A answers from your resume.`, 'good');
  }
}

const US_STATES = [
  'AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN',
  'IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH',
  'NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT',
  'VT','VA','WA','WV','WI','WY'
];

/**
 * Canonical set of Q&A entries representing the most common questions asked on
 * US job applications.  Grouped into labelled categories:
 *
 *   personal      — name, address, contact details, current employer
 *   work-auth     — legal right to work, visa sponsorship, age gate
 *   availability  — start date, notice period, employment type, overtime
 *   salary        — desired salary / hourly rate
 *   background    — background check, drug test, prior employment, non-compete,
 *                   driver's licence
 *   relocation    — willingness to relocate, relocation assistance, work
 *                   arrangement preference, travel percentage
 *   referral      — source of the job lead, employee referral, social/portfolio links
 *   demographics  — voluntary EEO / diversity fields (all "Prefer not to say" friendly)
 *   general       — education level, certifications, clearance, accommodation,
 *                   open-ended cover note
 *
 * Each entry shape: { question, answer, category, type, options? }
 *   type: 'short'    — single-line text input
 *         'dropdown' — <select> with the provided options array
 *         'text'     — multi-line textarea
 *
 * The `answer` field is intentionally empty here; it gets filled in by the user
 * (or pre-populated from profileData during future enhancements).
 *
 * @type {Array<{question: string, answer: string, category: string, type: string, options?: string[]}>}
 */
const DEFAULT_QA_QUESTIONS = [
  // ── Personal / Address ──
  { question: 'First Name', answer: '', category: 'personal', type: 'short' },
  { question: 'Last Name', answer: '', category: 'personal', type: 'short' },
  { question: 'Email Address', answer: '', category: 'personal', type: 'short' },
  { question: 'Phone Number', answer: '', category: 'personal', type: 'short' },
  { question: 'Street Address', answer: '', category: 'personal', type: 'short' },
  { question: 'Street Address Line 2 (Apt, Suite, Unit)', answer: '', category: 'personal', type: 'short' },
  { question: 'City', answer: '', category: 'personal', type: 'short' },
  // State dropdown: blank sentinel + all 50 states + DC + Other
  { question: 'State / Province', answer: '', category: 'personal', type: 'dropdown', options: [''].concat(US_STATES, ['Other']) },
  { question: 'ZIP / Postal Code', answer: '', category: 'personal', type: 'short' },
  // Full country list from lib/geoData.js — the old ten-entry list omitted most of
  // the world, Ireland among them, so an Irish applicant had no correct answer.
  {
    question: 'Country',
    answer: '',
    category: 'personal',
    type: 'dropdown',
    options: [''].concat((typeof JMGeo !== 'undefined' ? JMGeo.COUNTRIES : []), ['Other']),
  },
  // Ireland-specific address fields. They appear only when Country is Ireland,
  // because a County/Eircode prompt on a US application is noise — see the
  // showWhen support in renderQA().
  {
    question: 'County (Ireland)',
    answer: '',
    category: 'personal',
    type: 'dropdown',
    options: [''].concat(typeof JMGeo !== 'undefined' ? JMGeo.IRELAND_COUNTIES : []),
    showWhen: { question: 'Country', equals: ['Ireland'] },
  },
  {
    question: 'Town / City (Ireland)',
    answer: '',
    category: 'personal',
    type: 'short',
    showWhen: { question: 'Country', equals: ['Ireland'] },
  },
  {
    question: 'Eircode (Ireland)',
    answer: '',
    category: 'personal',
    type: 'short',
    showWhen: { question: 'Country', equals: ['Ireland'] },
  },
  { question: 'Current Job Title', answer: '', category: 'personal', type: 'short' },
  { question: 'Current Employer / Company', answer: '', category: 'personal', type: 'short' },

  // ── Work Authorization ──
  { question: 'Are you legally authorized to work in the United States?', answer: '', category: 'work-auth', type: 'dropdown', options: ['', 'Yes', 'No'] },
  { question: 'Will you now or in the future require sponsorship for employment visa status (e.g., H-1B)?', answer: '', category: 'work-auth', type: 'dropdown', options: ['', 'Yes', 'No'] },
  { question: 'Are you at least 18 years of age?', answer: '', category: 'work-auth', type: 'dropdown', options: ['', 'Yes', 'No'] },
  { question: 'Work authorization status', answer: '', category: 'work-auth', type: 'dropdown', options: ['', 'U.S. Citizen', 'Green Card Holder', 'H-1B Visa', 'EAD / OPT', 'TN Visa', 'L-1 Visa', 'Other'] },

  // ── Availability ──
  { question: 'Earliest available start date', answer: '', category: 'availability', type: 'short' },
  { question: 'Notice period for current employer', answer: '', category: 'availability', type: 'dropdown', options: ['', 'Immediately available', '1 week', '2 weeks', '3 weeks', '1 month', 'More than 1 month'] },
  { question: 'Desired employment type', answer: '', category: 'availability', type: 'dropdown', options: ['', 'Full-time', 'Part-time', 'Contract', 'Internship', 'Any'] },
  { question: 'Available to work overtime/weekends if needed?', answer: '', category: 'availability', type: 'dropdown', options: ['', 'Yes', 'No'] },

  // ── Salary ──
  { question: 'Desired annual salary (USD)', answer: '', category: 'salary', type: 'short' },
  { question: 'Desired hourly rate (if applicable)', answer: '', category: 'salary', type: 'short' },

  // ── Background ──
  { question: 'Willing to undergo a background check?', answer: '', category: 'background', type: 'dropdown', options: ['', 'Yes', 'No'] },
  { question: 'Willing to undergo a drug test?', answer: '', category: 'background', type: 'dropdown', options: ['', 'Yes', 'No'] },
  { question: 'Previously employed by or applied to this company?', answer: '', category: 'background', type: 'dropdown', options: ['', 'Yes', 'No'] },
  { question: 'Subject to a non-compete agreement?', answer: '', category: 'background', type: 'dropdown', options: ['', 'Yes', 'No'] },
  { question: 'Do you have a valid driver\'s license?', answer: '', category: 'background', type: 'dropdown', options: ['', 'Yes', 'No'] },

  // ── Relocation & Commute ──
  { question: 'Willing to relocate?', answer: '', category: 'relocation', type: 'dropdown', options: ['', 'Yes', 'No', 'Open to discussion'] },
  { question: 'Require relocation assistance?', answer: '', category: 'relocation', type: 'dropdown', options: ['', 'Yes', 'No'] },
  { question: 'Preferred work arrangement', answer: '', category: 'relocation', type: 'dropdown', options: ['', 'On-site', 'Hybrid', 'Remote', 'Flexible / Any'] },
  { question: 'Willingness to travel', answer: '', category: 'relocation', type: 'dropdown', options: ['', 'No travel', 'Up to 25%', 'Up to 50%', 'Up to 75%', '100% / Full-time travel'] },

  // ── Referral & Links ──
  { question: 'How did you hear about this position?', answer: '', category: 'referral', type: 'dropdown', options: ['', 'Company Website', 'LinkedIn', 'Indeed', 'Glassdoor', 'Employee Referral', 'Recruiter / Staffing Agency', 'University / Career Fair', 'Google Search', 'Social Media', 'Job Board (other)', 'Other'] },
  { question: 'Referred by a current employee? Name:', answer: '', category: 'referral', type: 'short' },
  { question: 'LinkedIn Profile URL', answer: '', category: 'referral', type: 'short' },
  { question: 'Portfolio / Personal Website URL', answer: '', category: 'referral', type: 'short' },
  { question: 'GitHub Profile URL', answer: '', category: 'referral', type: 'short' },

  // ── Demographics / EEO (Voluntary) ──
  // Clean question names — no examples that could confuse the AI
  { question: 'Gender', answer: '', category: 'demographics', type: 'dropdown', options: ['', 'Male', 'Female', 'Non-binary', 'Other', 'Prefer not to say'] },
  { question: 'Gender identity', answer: '', category: 'demographics', type: 'dropdown', options: ['', 'Man', 'Woman', 'Non-binary', 'Genderqueer / Genderfluid', 'Agender', 'Two-Spirit', 'Other', 'Prefer not to say'] },
  { question: 'Sexual orientation', answer: '', category: 'demographics', type: 'dropdown', options: ['', 'Straight / Heterosexual', 'Gay or Lesbian', 'Bisexual', 'Pansexual', 'Asexual', 'Queer', 'Other', 'Prefer not to say'] },
  { question: 'Pronouns', answer: '', category: 'demographics', type: 'dropdown', options: ['', 'He/Him', 'She/Her', 'They/Them', 'He/They', 'She/They', 'Other', 'Prefer not to say'] },
  { question: 'Race / Ethnicity', answer: '', category: 'demographics', type: 'dropdown', options: ['', 'American Indian or Alaska Native', 'Asian', 'Black or African American', 'Hispanic or Latino', 'Native Hawaiian or Pacific Islander', 'White', 'Two or more races', 'Other', 'Prefer not to say'] },
  { question: 'Are you Hispanic or Latino?', answer: '', category: 'demographics', type: 'dropdown', options: ['', 'Yes', 'No', 'Decline to self-identify'] },
  { question: 'Veteran status', answer: '', category: 'demographics', type: 'dropdown', options: ['', 'I am not a protected veteran', 'I identify as one or more of the classifications of a protected veteran', 'I am a disabled veteran', 'Decline to self-identify'] },
  { question: 'Disability status', answer: '', category: 'demographics', type: 'dropdown', options: ['', 'Yes, I have a disability (or previously had a disability)', 'No, I do not have a disability', 'I do not want to answer'] },

  // ── General ──
  { question: 'Highest level of education completed', answer: '', category: 'general', type: 'dropdown', options: ['', 'Less than High School', 'High School Diploma / GED', 'Some College (no degree)', "Associate's Degree", "Bachelor's Degree (BA/BS)", "Master's Degree (MA/MS/MBA)", 'Doctorate (PhD/EdD)', 'Professional Degree (JD/MD/DDS)', 'Prefer not to say'] },
  { question: 'Relevant certifications or professional licenses', answer: '', category: 'general', type: 'short' },
  { question: 'Security clearance', answer: '', category: 'general', type: 'dropdown', options: ['', 'None', 'Confidential', 'Secret', 'Top Secret', 'TS/SCI', 'Eligible but do not currently hold', 'Not applicable'] },
  { question: 'Able to perform essential functions of the job with or without accommodation?', answer: '', category: 'general', type: 'dropdown', options: ['', 'Yes', 'No'] },
  { question: 'Is there anything else you would like us to know?', answer: '', category: 'general', type: 'text' },
];

/**
 * The currently active Q&A category filter.
 * 'all' shows every entry; any other value is a category slug matched against
 * each entry's `category` field during renderQA().
 * @type {string}
 */
let activeQAFilter = 'all';

/**
 * "Load Common Questions" button handler.
 * Deduplicates against the current qaList (by lowercased question text) so
 * running the button multiple times is safe.  After loading, shows the
 * category filter toolbar and hides the button itself.
 */
document.getElementById('loadDefaultQABtn').addEventListener('click', () => {
  // Build a set of already-present question strings to avoid duplicates
  const existingQuestions = new Set(qaList.map(q => q.question.toLowerCase().trim()));
  let added = 0;
  for (const dq of DEFAULT_QA_QUESTIONS) {
    if (!existingQuestions.has(dq.question.toLowerCase().trim())) {
      // Spread to avoid sharing option array references with the DEFAULT constant
      qaList.push({ ...dq });
      added++;
    }
  }
  if (added === 0) {
    showToast('All common questions already loaded.', 'info');
  } else {
    showToast(`Added ${added} common questions. Fill in your answers and save.`, 'good');
  }
  renderQA();
  // Reveal the category filter now that we have categorised entries
  document.getElementById('qaCategoryFilter').style.display = 'block';
  // The button is no longer needed once the defaults are loaded
  document.getElementById('loadDefaultQABtn').style.display = 'none';
});

/**
 * Category filter button handler.
 * Marks the clicked button as active, updates `activeQAFilter`, and re-renders.
 */
document.querySelectorAll('.qa-filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    // Deactivate all filter buttons, then activate the clicked one
    document.querySelectorAll('.qa-filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    activeQAFilter = btn.dataset.cat;
    renderQA();
  });
});

/**
 * "Add Custom Q&A" button handler.
 * Appends a blank custom entry (category = 'custom') to the list and re-renders.
 */
document.getElementById('addQABtn').addEventListener('click', () => {
  if (qaList.length >= 200) {
    showToast('Q&A list is limited to 200 entries. Please remove some before adding new ones.', 'error');
    return;
  }
  qaList.push({ question: '', answer: '', category: 'custom' });
  renderQA();
});

/**
 * "Save Q&A" button handler.
 * Persists the current qaList via the background service worker.
 */
document.getElementById('saveQABtn').addEventListener('click', async () => {
  try {
    await sendMessage({ type: 'SAVE_QA_LIST', qaList });
    showToast('Q&A answers saved!', 'good');
  } catch (err) {
    showToast('Error: ' + err.message, 'error');
  }
});

// ─── AI settings ──────────────────────────────────────────────────────────────

/** Temperature slider — updates the adjacent numeric label in real time. */
const sTemp      = document.getElementById('sTemp');
const tempValue  = document.getElementById('tempValue');
sTemp.addEventListener('input', () => {
  tempValue.textContent = sTemp.value;
});

// ─── Provider UI ──────────────────────────────────────────────────────────────

/**
 * Populates the provider <select> from the registry object returned by
 * GET_PROVIDERS.  Free-tier providers get a visual label appended to their name.
 *
 * @param {Object.<string, {name: string, free?: boolean}>} providers - Provider registry.
 */
function populateProviderDropdown(providers) {
  const select = document.getElementById('sProvider');
  select.innerHTML = '';
  for (const [id, config] of Object.entries(providers)) {
    const option = document.createElement('option');
    option.value = id;
    // U+2014 em-dash used as separator before "Free tier" label
    option.textContent = config.name + (config.free ? ' \u2014 Free tier' : '');
    select.appendChild(option);
  }
}

/**
 * Show the "Clear saved keys" link only when aiSettings.keys has at
 * least one entry. Called from init() and after each successful Save.
 */
async function updateClearKeysVisibility() {
  const link = document.getElementById('clearSavedKeysBtn');
  if (!link) return;
  const stored = await chrome.storage.local.get('aiSettings');
  const count  = Object.keys(stored.aiSettings?.keys || {}).length;
  link.hidden  = count === 0;
}

/**
 * Updates the model dropdown, API key placeholder, and provider hint text
 * whenever the selected provider changes.
 * Prefers cached fetched models (from aiModels.<providerId>) over the curated
 * list; appends a "Custom…" option; restores the previous selection.
 *
 * @param {string} providerId - The provider ID key from the registry.
 * @returns {Promise<void>}
 */
async function updateProviderUI(providerId, desiredModelId) {
  const config = providerData[providerId];
  if (!config) return;

  const modelSelect = document.getElementById('sModel');
  const customInput = document.getElementById('sModelCustom');
  const refreshBtn  = document.getElementById('refreshModelsBtn');

  // Determine which model to restore after rebuilding the dropdown.
  // - If caller passed a desiredModelId (e.g. from saved settings on init),
  //   use that — caller knows best.
  // - Otherwise, capture whatever is currently selected (could be Custom…
  //   with a typed value, or a dropdown id).
  const currentModel = desiredModelId
    ? String(desiredModelId)
    : (customInput && !customInput.hidden && customInput.value.trim())
      ? customInput.value.trim()
      : modelSelect.value;

  // Reset Custom… state for the new provider.
  if (customInput) { customInput.hidden = true; customInput.value = ''; }

  // Prefer cached fetched models over the curated list.
  let cached = null;
  try {
    const stored = await chrome.storage.local.get('aiModels');
    cached = stored.aiModels?.[providerId]?.models || null;
  } catch (_) { /* ignore — fall back to curated */ }

  const models = (cached && cached.length) ? cached : (config.models || []);

  modelSelect.innerHTML = '';
  models.forEach(m => {
    const opt = document.createElement('option');
    opt.value       = m.id;
    opt.textContent = m.name;
    modelSelect.appendChild(opt);
  });

  // Always append Custom… last.
  const customOpt = document.createElement('option');
  customOpt.value       = '__custom__';
  customOpt.textContent = 'Custom…';
  modelSelect.appendChild(customOpt);

  // Restore selection. If the previous model isn't in the new list,
  // try Custom… with that value pre-filled.
  if (models.some(m => m.id === currentModel)) {
    modelSelect.value = currentModel;
  } else if (currentModel && currentModel !== '__custom__') {
    // Not in the list — surface as Custom… with the value pre-filled.
    modelSelect.value = '__custom__';
    if (customInput) {
      customInput.hidden = false;
      customInput.value  = currentModel;
    }
  } else {
    modelSelect.value = config.defaultModel || models[0]?.id || '';
  }

  // Update API key placeholder + hint (PRESERVED from the original updateProviderUI).
  document.getElementById('sApiKey').placeholder = config.keyPlaceholder || 'Enter API key...';
  const hintEl = document.getElementById('providerHint');
  if (hintEl) {
    if (config.keyUrl) {
      const freeBadge = config.free ? ' — Free tier' : '';
      hintEl.innerHTML = `<a href="${config.keyUrl}" target="_blank" rel="noopener" style="color:#3b82f6;text-decoration:none;">Get your API key here &rarr;</a>${freeBadge}`;
    } else {
      hintEl.innerHTML = config.hint || '';
    }
  }

  // Enable/disable the refresh button based on whether an API key is set.
  if (refreshBtn) refreshBtn.disabled = !document.getElementById('sApiKey').value.trim();

  // Clear any stale refresh-status message when switching providers.
  const status = document.getElementById('refreshStatus');
  if (status) { status.textContent = ''; status.className = 'refresh-status'; }
}

/** Refresh the model list and UI hints whenever the provider selection changes. */
document.getElementById('sProvider').addEventListener('change', async (e) => {
  const requestedProvider = e.target.value;
  await updateProviderUI(requestedProvider);
  // If the user toggles providers faster than storage can resolve,
  // two handler invocations race and the last *resolution* wins, not
  // the last *click*. Worst case is a transient UI mismatch (the field
  // shows the key for the previous provider). The next change
  // self-corrects. Acceptable for a settings form — formal locking
  // would add complexity without protecting against meaningful damage.

  // Auto-fill the API key field with the saved key for this provider
  // (if any). Empty string is also valid — means the user has explicitly
  // saved "no key" for this provider.
  // Shape contract: aiSettings.keys is { [providerId]: string }.
  // See lib/aiSettingsMigration.mjs — that helper runs inside
  // getSettings() in background.js and guarantees the field exists.
  const stored   = await chrome.storage.local.get('aiSettings');
  const savedKey = stored.aiSettings?.keys?.[requestedProvider] ?? '';
  const sApiKey  = document.getElementById('sApiKey');
  sApiKey.value  = savedKey;
  // Programmatic value-set doesn't fire 'input' — trigger it so the
  // existing input listener can toggle refreshModelsBtn.disabled.
  sApiKey.dispatchEvent(new Event('input'));
});

/** Show/hide the Custom… text input when the model dropdown selection changes. */
document.getElementById('sModel').addEventListener('change', (e) => {
  const customInput = document.getElementById('sModelCustom');
  if (!customInput) return;
  if (e.target.value === '__custom__') {
    customInput.hidden = false;
    customInput.focus();
  } else {
    customInput.hidden = true;
    customInput.value = '';
  }
});

/** Enable/disable the refresh button when the API key field is edited. */
document.getElementById('sApiKey').addEventListener('input', () => {
  const refreshBtn = document.getElementById('refreshModelsBtn');
  if (refreshBtn) refreshBtn.disabled = !document.getElementById('sApiKey').value.trim();
});

/** Clear saved keys button: wiping all provider keys after user confirmation. */
document.getElementById('clearSavedKeysBtn').addEventListener('click', async (e) => {
  e.preventDefault();
  const ok = confirm('Clear all saved API keys? The currently-typed key stays.');
  if (!ok) return;

  // Read current settings, wipe keys, write back.
  const stored = await chrome.storage.local.get('aiSettings');
  const next = { ...(stored.aiSettings || {}), keys: {} };
  await sendMessage({ type: 'SAVE_SETTINGS', settings: next });

  await updateClearKeysVisibility();
});

/** 🔄 Refresh models button: fetches live models and rebuilds the dropdown. */
document.getElementById('refreshModelsBtn').addEventListener('click', async () => {
  const refreshBtn  = document.getElementById('refreshModelsBtn');
  const modelSelect = document.getElementById('sModel');
  const customInput = document.getElementById('sModelCustom');
  const status      = document.getElementById('refreshStatus');
  const providerId  = document.getElementById('sProvider').value;
  const apiKey      = document.getElementById('sApiKey').value.trim();

  if (!apiKey) {
    status.textContent = 'Set an API key first';
    status.className   = 'refresh-status error';
    return;
  }

  refreshBtn.disabled = true;
  refreshBtn.classList.add('spinning');
  status.textContent = '';
  status.className   = 'refresh-status';

  try {
    const result = await sendMessage({ type: 'LIST_MODELS', provider: providerId, apiKey });

    // Race-condition defense: drop the response if the user changed providers mid-fetch.
    if (!result || result.providerId !== document.getElementById('sProvider').value) {
      return;
    }

    const models = result.models || [];

    // Save current selection (including Custom…) before re-rendering.
    const wasCustom  = modelSelect.value === '__custom__';
    const previousId = wasCustom ? (customInput.value || '').trim() : modelSelect.value;

    modelSelect.innerHTML = '';
    models.forEach(m => {
      const opt = document.createElement('option');
      opt.value       = m.id;
      opt.textContent = m.name;
      modelSelect.appendChild(opt);
    });
    const customOpt = document.createElement('option');
    customOpt.value       = '__custom__';
    customOpt.textContent = 'Custom…';
    modelSelect.appendChild(customOpt);

    // Try to restore the prior selection.
    let switchedAwayFrom = null;
    const wasManualCustom = wasCustom && previousId && !models.some(m => m.id === previousId);

    if (models.some(m => m.id === previousId)) {
      // Prior id still exists in the refreshed list.
      modelSelect.value   = previousId;
      customInput.hidden  = true;
      customInput.value   = '';
    } else if (wasManualCustom) {
      // User had typed a custom id — preserve it (manual entry is the
      // escape hatch from the refreshed list, not a fallback for stale
      // dropdown selections).
      modelSelect.value   = '__custom__';
      customInput.hidden  = false;
      customInput.value   = previousId;
    } else {
      // Previously-selected dropdown id is no longer in the refreshed
      // list — fall back to default and tell the user we switched.
      const config = providerData[providerId];
      const fallback = config?.defaultModel || models[0]?.id || '';
      modelSelect.value   = fallback;
      customInput.hidden  = true;
      customInput.value   = '';
      if (previousId && previousId !== fallback) switchedAwayFrom = previousId;
    }

    if (models.length === 0) {
      status.textContent = 'No chat models found — use Custom… to enter a model ID manually';
      status.className   = 'refresh-status error';
    } else {
      const providerName = providerData[providerId]?.name || providerId;
      let msg = `Refreshed ${models.length} models from ${providerName}`;
      if (switchedAwayFrom) {
        msg += `. "${switchedAwayFrom}" is no longer available — switched to ${modelSelect.value}.`;
      }
      status.textContent = msg;
      status.className   = 'refresh-status success';
      setTimeout(() => {
        if (status.classList.contains('success')) {
          status.textContent = '';
          status.className   = 'refresh-status';
        }
      }, 3000);
    }
  } catch (err) {
    status.textContent = (err && err.message) || 'Could not refresh models';
    status.className   = 'refresh-status error';
  } finally {
    refreshBtn.disabled = !document.getElementById('sApiKey').value.trim();
    refreshBtn.classList.remove('spinning');
  }
});

/**
 * Toggle API key field visibility between password-masked and plain text.
 * Button label changes between 'Show' and 'Hide' accordingly.
 */
document.getElementById('toggleKeyBtn').addEventListener('click', () => {
  const input = document.getElementById('sApiKey');
  const btn   = document.getElementById('toggleKeyBtn');
  if (input.type === 'password') {
    input.type    = 'text';
    btn.textContent = 'Hide';
  } else {
    input.type    = 'password';
    btn.textContent = 'Show';
  }
});

/**
 * "Test Connection" button handler.
 * Saves settings first (so the background uses the latest values), then sends a
 * TEST_CONNECTION message and displays the result inline.
 */
document.getElementById('testConnBtn').addEventListener('click', async () => {
  const resultEl = document.getElementById('testResult');
  // Reset to hidden/neutral state before the new attempt
  resultEl.className    = 'test-result';
  resultEl.style.display = 'none';

  // Always save before testing so the background has the current key/model
  await saveSettings();

  try {
    resultEl.textContent   = 'Testing connection...';
    resultEl.className     = 'test-result loading';
    resultEl.style.display = 'block';

    const data = await sendMessage({ type: 'TEST_CONNECTION' });
    resultEl.textContent = 'Connection successful!';
    resultEl.className   = 'test-result success';
  } catch (err) {
    resultEl.textContent = 'Connection failed: ' + err.message;
    resultEl.className   = 'test-result error';
  }
});

/** "Save Settings" button — delegates to saveSettings() then shows a toast. */
document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  await saveSettings();
  showToast('Settings saved!', 'good');
});

/**
 * Collects the current values from the settings form and persists them via the
 * background service worker (SAVE_SETTINGS message).
 * Called both from the save button and pre-emptively before a connection test.
 */
async function saveSettings() {
  const modelSelect = document.getElementById('sModel');
  const customInput = document.getElementById('sModelCustom');
  const model = (modelSelect.value === '__custom__')
    ? (customInput.value || '').trim()
    : modelSelect.value;

  if (!model) {
    // Surface inline rather than silently save an empty string.
    const result = document.getElementById('testResult');
    if (result) {
      result.textContent = 'Model is required — pick one from the dropdown or use Custom… to enter an ID';
      result.className   = 'test-result error';
      result.style.display = 'block';
    }
    return;
  }

  // Read existing per-provider keys so we don't blow them away. The
  // active key for the current provider is stamped in (or overwritten
  // by) the just-typed value.
  const provider    = document.getElementById('sProvider').value;
  const apiKey      = document.getElementById('sApiKey').value.trim();
  const stored      = await chrome.storage.local.get('aiSettings');
  const existingKeys = stored.aiSettings?.keys || {};
  const keys        = { ...existingKeys, [provider]: apiKey };

  const settings = {
    provider,
    apiKey,
    model,
    temperature: parseFloat(document.getElementById('sTemp').value),
    keys,
    // Kept here so pressing "Save Settings" does not wipe the advice preference: the worker replaces
    // the whole object, so every field it holds has to be sent.
    showRewriteRecommendations: document.getElementById('sShowRecs')
      ? document.getElementById('sShowRecs').checked
      : true
  };
  await sendMessage({ type: 'SAVE_SETTINGS', settings });
  await updateClearKeysVisibility();
}

// ─── Backup & restore ─────────────────────────────────────────────────────────

/**
 * Shows the backup/restore outcome next to the buttons rather than in a toast:
 * the messages here explain a refusal (wrong file, newer format) and need to stay
 * on screen while the person decides what to do next.
 */
function showBackupResult(message, isError) {
  const el = document.getElementById('backupResult');
  if (!el) return;
  el.textContent = message;
  el.className = 'test-result ' + (isError ? 'error' : 'success');
  el.style.display = 'block';
}

document.getElementById('exportDataBtn').addEventListener('click', async () => {
  try {
    const storage = await chrome.storage.local.get(null);
    const version = chrome.runtime.getManifest().version;
    const backup = JMBackup.build(storage, { extensionVersion: version });
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = JMBackup.filename(version);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showBackupResult(
      `Exported ${Object.keys(backup.data).length} sections to ${link.download}. It contains your API keys — store it privately.`,
      false,
    );
  } catch (e) {
    showBackupResult(`Export failed: ${e.message}`, true);
  }
});

document.getElementById('importDataInput').addEventListener('change', async (event) => {
  const input = event.target;
  const file = input.files && input.files[0];
  input.value = ''; // let the same file be chosen twice in a row after a fix
  if (!file) return;

  const proceed = confirm(
    'Importing replaces your current profile, Q&A answers, saved and applied jobs and AI settings ' +
      'with the contents of this file. Continue?',
  );
  if (!proceed) return;

  try {
    const { data, meta } = JMBackup.parse(await file.text());
    await chrome.storage.local.set(data);
    const sections = Object.keys(data).length;
    const when = meta.exportedAt ? ` exported ${meta.exportedAt}` : '';
    const ignored = meta.ignoredKeys.length ? ` (${meta.ignoredKeys.length} unrecognised section(s) ignored)` : '';
    showBackupResult(`Imported ${sections} sections from a backup${when}${ignored}. Reloading…`, false);
    setTimeout(() => window.location.reload(), 1200);
  } catch (e) {
    showBackupResult(e.message, true);
  }
});

// ─── Q&A migration ────────────────────────────────────────────────────────────

/**
 * Upgrades stored Q&A entries so that their `type` and `options` fields match
 * the current DEFAULT_QA_QUESTIONS definitions.
 *
 * This is needed when defaults are updated after a user has already saved their
 * answers — for example, when a question's type is changed from 'text' to
 * 'dropdown' or new options are added to an existing dropdown.
 *
 * Migration rules (per stored entry):
 *   1. Look up the entry by its exact question text in the defaults map.
 *   2. If no match, leave the entry unchanged (it is user-custom).
 *   3. If the stored type differs from the default type, OR the stored entry is
 *      a dropdown but is missing its options array, copy `type` and `options`
 *      from the default.  The user's answer is always preserved.
 *   4. If anything changed, silently re-save the full list to storage so the
 *      migration is only applied once.
 *
 * @param {Array} stored - The raw qaList loaded from chrome.storage.
 * @returns {Array} The (possibly updated) list; safe to assign directly to `qaList`.
 */
function migrateQAList(stored, dismissedQuestions) {
  // The rules live in lib/qaMigration.js so they can be unit-tested; this keeps the
  // persistence side (re-save once, then the stored list is already clean).
  const { list, changed } = JMQaMigration.migrate(stored, DEFAULT_QA_QUESTIONS, dismissedQuestions);
  if (changed) {
    sendMessage({ type: 'SAVE_QA_LIST', qaList: list }).catch(() => {});
  }
  return list;
}

// ─── Initialisation ───────────────────────────────────────────────────────────

/**
 * Bootstraps the profile page by fetching all persisted data in parallel, then
 * populating every section of the UI.
 *
 * Load order (all four fetches run concurrently via Promise.all):
 *   1. GET_PROFILE   → profileData + form population
 *   2. GET_QA_LIST   → qaList (migrated) + Q&A render
 *   3. GET_SETTINGS  → provider/model/key/temperature form
 *   4. GET_PROVIDERS → provider dropdown (must come before settings apply)
 *
 * After the parallel fetches, also fires loadAppliedJobs() and loadProfileSlots()
 * sequentially (they can start immediately but do not block the UI).
 */
async function init() {
  // The page says whose product it is, from the one brand resolver.
  if (window.JMBrand) document.title = window.JMBrand.name + ' — Profile';
  try {
    // Fan out all four background requests simultaneously for fastest page load
    const [profile, qa, settings, providers] = await Promise.all([
      sendMessage({ type: 'GET_PROFILE'   }),
      sendMessage({ type: 'GET_QA_LIST'   }),
      sendMessage({ type: 'GET_SETTINGS'  }),
      sendMessage({ type: 'GET_PROVIDERS' })
    ]);

    // Populate provider dropdown from the registry (single source of truth for providers)
    if (providers) {
      providerData = providers;
      populateProviderDropdown(providers);
    }

    if (profile) {
      profileData = profile;
      populateProfileForm();
      // Show the name / file name in the upload zone so users know a resume is loaded
      const displayName = profile.resumeFileName || profile.name || 'Resume';
      showResumeLoaded(displayName);
    }

    if (qa && qa.length) {
      // Run migration before displaying — fixes stale type/options from old saves,
      // and adds built-in questions the saved list predates (e.g. Ireland's County /
      // Town / Eircode) unless the user removed them on purpose.
      const { qaDismissedDefaults = [] } = await chrome.storage.local.get('qaDismissedDefaults');
      qaList = migrateQAList(qa, qaDismissedDefaults);
      renderQA();
    }

    if (settings) {
      // Apply stored settings to the form; fall back to sensible defaults if missing
      document.getElementById('sProvider').value = settings.provider || 'anthropic';
      document.getElementById('sApiKey').value  = settings.apiKey || '';
      // updateProviderUI must run after both provider and apiKey are set so the
      // model list, refresh button state, and selection restore are all correct.
      // It is now async — await so the dropdown is populated before we continue.
      await updateProviderUI(settings.provider || 'anthropic', settings.model);
      // NOTE: sModel.value is now restored by updateProviderUI (cached-first + restore
      // logic), so the previous explicit assignment is no longer needed here.
      // Nullish coalescing: treat null/undefined as 0.3, but allow stored 0
      document.getElementById('sTemp').value    = settings.temperature ?? 0.3;
      tempValue.textContent                      = settings.temperature ?? 0.3;
    }

    // Update visibility of the "Clear saved keys" link
    await updateClearKeysVisibility();

    // Pre-load applied jobs so the Applied tab is ready before the user clicks it
    loadAppliedJobs();
    // Load multi-slot state (activeSlot, profileSlots, slotNames) from local storage
    await loadProfileSlots();
  } catch (err) {
    // Silently swallow init errors — the UI degrades gracefully to empty state
  }
}

// ─── HTML escaping utilities ──────────────────────────────────────────────────

/**
 * Escapes a string for safe insertion as HTML text content.
 * Uses the browser's own serialiser to avoid hand-rolled regex escaping.
 *
 * @param {string} str - Raw string that may contain HTML special characters.
 * @returns {string} HTML-safe string.
 */
function escapeHTML(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

/**
 * Escapes a string for safe insertion into an HTML attribute value (double-quoted).
 * Handles the four characters that can break out of a quoted attribute context.
 *
 * @param {string} str - Raw attribute value string.
 * @returns {string} Attribute-safe string.
 */
function escapeAttr(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ─── Applied jobs tracker ─────────────────────────────────────────────────────

/**
 * Fetches the applied-jobs list from the background and passes it to renderAppliedJobs.
 * Errors are silently swallowed — the section simply stays empty.
 */
async function loadAppliedJobs() {
  try {
    const jobs = await sendMessage({ type: 'GET_APPLIED_JOBS' });
    renderAppliedJobs(jobs || []);
  } catch (err) {
    // Silently fail — the applied jobs section will show the empty state
  }
}

/**
 * Renders the applied-jobs tracker as an HTML table.
 * Shows an empty-state message when the list is empty.
 * Each row has a Delete button that immediately removes the job from storage
 * and refreshes the table.
 *
 * Score badges are coloured by threshold:
 *   >= 70 → green (strong match)
 *   45-69 → amber (good match)
 *   <  45 → red   (weak match)
 *
 * @param {Array<{id: string, title: string, company: string, location: string,
 *                salary: string, date: string, url: string, score: number}>} jobs
 */
function renderAppliedJobs(jobs) {
  const container = document.getElementById('appliedJobsList');
  const countEl   = document.getElementById('appliedCount');

  if (!jobs.length) {
    container.innerHTML = '<div class="applied-empty">No applied jobs yet. Use the side panel on a job posting to mark jobs as applied.</div>';
    countEl.textContent = '';
    return;
  }

  // Pluralise "job" / "jobs" based on count
  countEl.textContent = jobs.length + ' job' + (jobs.length === 1 ? '' : 's') + ' applied';

  let html = `<table class="applied-table">
    <thead>
      <tr>
        <th>Score</th>
        <th>Title</th>
        <th>Company</th>
        <th>Location</th>
        <th>Salary</th>
        <th>Date</th>
        <th></th>
      </tr>
    </thead>
    <tbody>`;

  for (const job of jobs) {
    // Colour-code the score badge based on the match quality thresholds
    const scoreClass = job.score >= 70 ? 'green' : job.score >= 45 ? 'amber' : 'red';
    const title    = escapeHTML(job.title    || 'Unknown');
    const company  = escapeHTML(job.company  || '');
    const location = escapeHTML(job.location || '-');
    const salary   = escapeHTML(job.salary   || '-');
    const date     = escapeHTML(job.date     || '');
    const url      = escapeAttr(job.url      || '#');

    html += `<tr>
      <td><span class="score-badge score-badge-${scoreClass}">${job.score || 0}</span></td>
      <td><a href="${url}" target="_blank" rel="noopener">${title}</a></td>
      <td>${company}</td>
      <td>${location}</td>
      <td>${salary}</td>
      <td>${date}</td>
      <td><button class="btn btn-danger btn-sm delete-applied" data-id="${escapeAttr(job.id)}">Delete</button></td>
    </tr>`;
  }

  html += '</tbody></table>';
  container.innerHTML = html;

  // Wire delete buttons after the HTML is in the DOM
  container.querySelectorAll('.delete-applied').forEach(btn => {
    btn.addEventListener('click', async () => {
      try {
        await sendMessage({ type: 'DELETE_APPLIED_JOB', jobId: btn.dataset.id });
        showToast('Job removed.', 'good');
        // Reload the full list so the deleted row is gone and the count is correct
        loadAppliedJobs();
      } catch (err) {
        showToast('Error: ' + err.message, 'error');
      }
    });
  });
}

// ─── Profile slot management ──────────────────────────────────────────────────
// Three named resume slots allow the user to maintain separate profiles for
// different types of job (e.g. engineering, management, consulting).
// The active slot's data is kept in sync with `profileData`; switching slots
// saves the current profile via a deep-copy, then loads the target slot's data.

/**
 * Index of the currently active resume slot (0, 1, or 2).
 * @type {number}
 */
let activeSlot = 0;

/**
 * Per-slot state that is not part of the resume itself: its lock, the job it was tailored for, and
 * which sections the user has reviewed.
 *
 * It sits beside `profileSlots` rather than inside a profile, because it describes the *slot* — a job
 * and a review — not the candidate. `lib/resumeBuild.js` holds the rules; this file only draws them.
 */
let slotMeta = [];

/** Auto-save on by default: that was the behaviour before there was a setting to turn it off. */
let jmAutoSave = true;

/**
 * Array of up to three saved profile snapshots.  null means the slot is empty.
 * Persisted as 'profileSlots' in chrome.storage.local.
 * @type {(Object|null)[]}
 */
let profileSlots = [null, null, null];

/**
 * Display names for the three slots.  Persisted as 'slotNames' in
 * chrome.storage.local and editable via the slot name input.
 * @type {string[]}
 */
let slotNames = ['Master', 'Resume 2', 'Resume 3'];

/**
 * Reads the plain-text header fields from the DOM form back into `profileData`.
 * Called before snapshot-copying the active slot, so the snapshot captures any
 * unsaved edits the user may have typed since the last explicit save.
 */
function syncCurrentProfileFromForm() {
  profileData.name     = document.getElementById('pName').value.trim();
  profileData.email    = document.getElementById('pEmail').value.trim();
  profileData.phone    = document.getElementById('pPhone').value.trim();
  profileData.location = document.getElementById('pLocation').value.trim();
  profileData.linkedin = document.getElementById('pLinkedin').value.trim();
  profileData.website  = document.getElementById('pWebsite').value.trim();
  profileData.summary  = document.getElementById('pSummary').value.trim();
}

/**
 * Refreshes the visual state of all slot buttons to reflect:
 *   - Which slot is active (bold/highlighted via 'active' class)
 *   - Which slots contain data ('has-data' class adds a visual indicator)
 *   - The current human-readable name for each slot
 * Also updates the slot name input to show the active slot's name for editing.
 */
// ── Slot lock and the review gate ────────────────────────────────────────────────────────────────
// The rules live in `lib/resumeBuild.js`. This section only draws them: it never decides for itself
// whether a CV may be built — it asks, and shows the answer.

const DEFAULT_SLOT_INDEX = 0;

function builder() {
  return window.JMResumeBuild || null;
}

/** Slot meta for the three slots, defaulted from whatever was stored — old storage has none of it. */
function normaliseSlotMeta(stored) {
  const B = builder();
  const list = [];
  for (let i = 0; i < 3; i += 1) {
    if (B) list.push(B.metaFor(Array.isArray(stored) ? stored : [], i));
    else list.push({ name: '', locked: i === 0, job: null, review: { summary: false, skills: false, experience: {} }, generatedAt: '' });
  }
  // Names written by an older build live in `slotNames`; fold them in rather than overwrite them.
  return B ? B.mergeLegacyNames(list, slotNames) : list;
}

function saveSlotMeta() {
  return chrome.storage.local.set({ slotMeta }).catch(() => {});
}

/**
 * `#slot=3` (or `?slot=3`) in this page's address, or null.
 *
 * The panel's RESUME row opens a slot directly; without this the page would open on whichever slot
 * was active last, and the user would have to find the one they just clicked.
 */
function slotFromLocation() {
  const B = builder();
  const limit = B ? B.SLOT_COUNT : 3;
  const match = /(?:#|&|\?)slot=(\d+)/.exec(window.location.hash + window.location.search);
  if (!match) return null;
  const index = Number(match[1]);
  return Number.isInteger(index) && index >= 0 && index < limit ? index : null;
}

/**
 * The name a hand-made copy would take, taken from the job that was analysed last.
 *
 * A suggestion in the field, selected so it can be typed over — never applied on its own: a copy made
 * by hand may be for a job the extension has never seen.
 */
async function suggestSlotName() {
  const B = builder();
  if (!B) return '';
  try {
    const result = await chrome.storage.local.get('jm_lastAnalysis');
    const last = result && result.jm_lastAnalysis;
    if (!last) return '';
    const label = B.label({ role: last.title, company: last.company });
    return label === 'untitled' ? '' : label;
  } catch (e) {
    return '';
  }
}

/** The slots as the builder sees them, with the slot on screen taken from the live form. */
function slotsForBuild() {
  const copy = Array.isArray(profileSlots) ? profileSlots.slice() : [null, null, null];
  copy[activeSlot] = profileData;
  return copy;
}

function reviewLabel(id) {
  if (id === 'summary') return 'Professional summary';
  if (id === 'skills') return 'Skill tag lines';
  const match = /^experience:(\d+)$/.exec(String(id));
  if (!match) return String(id);
  const index = Number(match[1]);
  const entry = (profileData.experience || [])[index] || {};
  const title = String(entry.title || '').trim();
  return `Experience #${index + 1}${title ? ` — ${title}` : ''}`;
}

/**
 * Draw the lock for the active slot.
 *
 * A locked resume is read-only on this page: its fields are disabled and so is Save. The lock is not
 * ceremony — it is that the CV every tailored resume is copied from cannot be changed by accident, by
 * an AI action, or by a save nobody meant to press.
 */
function renderSlotState() {
  const B = builder();
  const badge = document.getElementById('slotLockBadge');
  const why = document.getElementById('slotLockWhy');
  const toggle = document.getElementById('slotLockToggle');
  if (!badge || !toggle) return;

  const meta = B ? B.metaFor(slotMeta, activeSlot) : slotMeta[activeSlot];
  const locked = !!(meta && meta.locked);
  badge.textContent = locked ? 'Locked' : 'Unlocked';
  badge.classList.toggle('open', !locked);
  toggle.textContent = locked ? 'Unlock' : 'Lock';
  if (why) {
    if (activeSlot === DEFAULT_SLOT_INDEX) {
      why.textContent = locked
        ? 'The master resume: nothing edits it while it is locked, and every tailored resume is copied from it.'
        : 'Unlocked — hand edits here reach the master resume and every copy made from it afterwards.';
    } else {
      const job = meta && meta.job ? `${meta.job.role || ''}${meta.job.company ? ` at ${meta.job.company}` : ''}` : '';
      // A slot with no job is not pretending to have one: it says what it is and what would name it.
      why.textContent = job.trim()
        ? `Tailored for ${job.trim()}.`
        : 'No job attached yet — name this copy below, or copy it in from a job analysis and it takes that job\u2019s name.';
    }
  }
  // The master cannot be cleared — it is the resume every copy is made from.
  const clearBtn = document.getElementById('clearSlotBtn');
  if (clearBtn) {
    clearBtn.disabled = activeSlot === DEFAULT_SLOT_INDEX;
    clearBtn.title = activeSlot === DEFAULT_SLOT_INDEX
      ? 'The master resume cannot be cleared'
      : 'Empty this slot and return it to Free';
  }
  applyLockToForm(locked);
  renderReviewList();
  if (typeof renderMissingSkills === 'function') renderMissingSkills();
}

/** Read-only when locked: the fields, Save, and the upload that would replace the resume. */
function applyLockToForm(locked) {
  const tab = document.getElementById('tab-profile');
  if (!tab) return;
  tab.querySelectorAll('input, textarea, select').forEach(el => {
    if (el.closest('#slotLockRow')) return;
    el.disabled = locked;
  });
  const saveBtn = document.getElementById('saveProfileBtn');
  if (saveBtn) {
    saveBtn.disabled = locked;
    saveBtn.title = locked ? 'Unlock this resume to edit it' : '';
  }
}

/** The review checklist. The default resume has none: it is exempt, and says so by not showing it. */
function renderReviewList() {
  const card = document.getElementById('reviewCard');
  const list = document.getElementById('reviewList');
  const intro = document.getElementById('reviewIntro');
  if (!card || !list) return;
  const B = builder();
  if (!B || activeSlot === DEFAULT_SLOT_INDEX) {
    card.style.display = 'none';
    return;
  }
  card.style.display = '';
  if (intro) {
    intro.textContent = 'Tick each section once you have read it for this job. A tailored CV is built only when every box is ticked.';
  }
  const meta = B.metaFor(slotMeta, activeSlot);
  const entryCount = (profileData.experience || []).length;
  list.innerHTML = '';
  B.reviewIds(entryCount).forEach(id => {
    const row = document.createElement('label');
    row.className = 'review-item';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = B.isReviewed(meta, id);
    box.addEventListener('change', () => toggleReviewed(id, box.checked));
    const text = document.createElement('span');
    text.textContent = reviewLabel(id);
    row.append(box, text);
    list.appendChild(row);
  });
  renderReviewGate();
}

function toggleReviewed(id, value) {
  const B = builder();
  if (!B) return;
  slotMeta[activeSlot] = B.setReviewed(B.metaFor(slotMeta, activeSlot), id, value);
  void saveSlotMeta();
  renderReviewGate();
}

function renderReviewGate() {
  const gate = document.getElementById('reviewGate');
  const B = builder();
  if (!gate || !B) return;
  const verdict = B.canGenerate({
    meta: B.metaFor(slotMeta, activeSlot),
    index: activeSlot,
    profiles: slotsForBuild(),
    experienceCount: (profileData.experience || []).length,
  });
  gate.classList.toggle('ready', verdict.ok);
  if (verdict.ok) {
    gate.textContent = 'Ready to build';
    gate.title = '';
    return;
  }
  const count = verdict.missing.length;
  gate.textContent = verdict.why === 'empty-slot'
    ? 'Empty slot'
    : `${count} section${count === 1 ? '' : 's'} to review`;
  gate.title = verdict.missing.map(reviewLabel).join(' \u00b7 ');
}

document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.getElementById('slotLockToggle');
  if (toggle) {
    toggle.addEventListener('click', async () => {
      const B = builder();
      if (!B) return;
      const nextLocked = !B.metaFor(slotMeta, activeSlot).locked;
      slotMeta = B.setLocked(slotMeta, activeSlot, nextLocked);
      await saveSlotMeta();
      renderSlotState();
      showToast(nextLocked ? 'Resume locked — nothing edits it now.' : 'Resume unlocked — you can edit it.', 'good');
    });
  }
  const autoSave = document.getElementById('sAutoSave');
  if (autoSave) {
    autoSave.addEventListener('change', async () => {
      jmAutoSave = !!autoSave.checked;
      await chrome.storage.local.set({ jmAutoSave });
      showToast(jmAutoSave ? 'Profile saves automatically.' : 'Auto-save off — press Save when you are done.', 'info');
    });
  }
  const reminder = document.getElementById('saveReminderBtn');
  if (reminder) {
    reminder.addEventListener('click', () => {
      const save = document.getElementById('saveProfileBtn');
      if (save && !save.disabled) save.click();
    });
  }
});

function updateSlotButtons() {
  const B = builder();
  const count = B ? B.SLOT_COUNT : 3;
  const host = document.getElementById('profileSlotBtns');
  if (host) {
    // Build once; afterwards only the labels and classes change, so a click never lands on a
    // button that has just been replaced under the pointer.
    while (host.children.length < count) {
      const index = host.children.length;
      const btn = document.createElement('button');
      btn.className = 'btn btn-sm profile-slot-btn';
      btn.dataset.slot = String(index);
      btn.addEventListener('click', () => { void selectSlot(index); });
      host.appendChild(btn);
    }
    Array.from(host.children).forEach((btn, slot) => {
      btn.classList.toggle('active', slot === activeSlot);
      btn.classList.toggle('has-data', !!profileSlots[slot]);
      btn.textContent = B ? B.displayName(slotMeta[slot], slot, !!profileSlots[slot]) : `Resume ${slot + 1}`;
      btn.title = slot === 0
        ? 'The master resume — every tailored copy is made from it'
        : (profileSlots[slot] ? 'Open this resume' : 'Free slot');
    });
  }
  // Populate the rename input with the active slot's current name. The master is not renamed:
  // its name is what tells the user which slot is the one every resume is copied from.
  const nameInput = document.getElementById('slotNameInput');
  const renameBtn = document.getElementById('saveSlotNameBtn');
  const isMaster = activeSlot === 0;
  if (nameInput) {
    // The field holds the name that was given, not the fallback it falls back to: pre-filling
    // "Resume 2" would make the placeholder a real name the first time someone pressed Rename.
    const named = builder() && slotMeta[activeSlot] ? String(slotMeta[activeSlot].name || '') : '';
    nameInput.value = isMaster ? '' : named;
    nameInput.placeholder = isMaster
      ? 'The master profile is always called Master'
      : 'e.g. Principal AI Architect (Presidio)';
    nameInput.disabled = isMaster || !!(slotMeta[activeSlot] && slotMeta[activeSlot].locked);
  }
  if (renameBtn) renameBtn.disabled = isMaster || !!(slotMeta[activeSlot] && slotMeta[activeSlot].locked);

  // Target list for "Copy this resume to": every slot except the active one, and never the master —
  // the master is the resume every tailored copy is made FROM, so copying into it would overwrite the
  // candidate's own record with a job-specific edit.
  const target = document.getElementById('copySlotTarget');
  if (target) {
    const previous = target.value;
    target.innerHTML = '';
    const targetCount = B ? B.SLOT_COUNT : 3;
    for (let slot = 1; slot < targetCount; slot += 1) {
      if (slot === activeSlot) continue;
      const label = builder() ? builder().displayName(slotMeta[slot], slot, !!profileSlots[slot]) : `Resume ${slot + 1}`;
      const option = document.createElement('option');
      option.value = String(slot);
      // Say plainly whether the copy will overwrite something
      // A dash, not brackets: the label itself ends in "(Company)", so "(empty)" after it read as a
      // second, contradictory parenthesis.
      option.textContent = `${label} — ${profileSlots[slot] ? 'has a resume, will be replaced' : 'empty'}`;
      target.appendChild(option);
    }
    if (previous && target.querySelector(`option[value="${previous}"]`)) target.value = previous;
  }
}

/**
 * Loads the multi-slot state from chrome.storage.local and refreshes the UI.
 * Called during init.  Silently ignores storage errors (extension context loss,
 * incognito mode, etc.).
 */
async function loadProfileSlots() {
  try {
    const result = await chrome.storage.local.get(['profileSlots', 'activeProfileSlot', 'slotNames', 'slotMeta', 'jmAutoSave']);
    const B0 = window.JMResumeBuild;
    profileSlots = B0 ? B0.padSlots(result.profileSlots || [], B0.SLOT_COUNT) : (result.profileSlots || [null, null, null]);
    activeSlot   = result.activeProfileSlot || 0;
    slotNames    = result.slotNames || ['Master', 'Resume 2', 'Resume 3'];
    slotMeta     = normaliseSlotMeta(result.slotMeta);
    // The panel opens this page with `#slot=N`; the slot the user asked for wins over the stored one.
    const requested = slotFromLocation();
    if (requested !== null) activeSlot = requested;
    jmAutoSave   = result.jmAutoSave !== false;
    const autoSaveBox = document.getElementById('sAutoSave');
    if (autoSaveBox) autoSaveBox.checked = jmAutoSave;
    updateSlotButtons();
    renderSlotState();
  } catch (e) { /* ignore */ }
}

/**
 * Slot button click handler.
 * Switching slots involves three steps:
 *   1. Snapshot the current profile (with any unsaved form edits) into the old slot.
 *   2. Load the new slot's profile (or blank it if the slot is empty).
 *   3. Persist the updated slots + active index to chrome.storage.local so the
 *      background service worker also sees the newly active profile.
 */
/**
 * Show one slot in the form.
 *
 * Lives here rather than inside a per-button listener because the buttons are built from the model
 * now — ten of them, and a slot can be cleared and reused without the page reloading.
 */
async function selectSlot(newSlot) {
  // No-op if the user clicks the already-active slot
  if (newSlot === activeSlot) return;

    // Step 1: Capture any form edits and snapshot the current profile
    syncCurrentProfileFromForm();
    // Deep-copy via JSON round-trip to break object references
    profileSlots[activeSlot] = JSON.parse(JSON.stringify(profileData));
    activeSlot = newSlot;

    const newProfile = profileSlots[activeSlot];
    if (newProfile) {
      // Step 2a: Slot has data — deep-copy it into profileData and repopulate the form
      profileData = JSON.parse(JSON.stringify(newProfile));
      populateProfileForm();
      // Show the resume filename or name in the upload zone
      const displayName = profileData.resumeFileName || profileData.name || 'Resume';
      showResumeLoaded(displayName);
    } else {
      // Step 2b: Slot is empty — reset profileData and restore the default upload zone
      profileData = {
        name: '', email: '', phone: '', location: '', linkedin: '', website: '',
        summary: '', skills: [], experience: [], education: [], certifications: [], projects: []
      };
      populateProfileForm();
      // Restore the original drag-and-drop prompt in the upload zone
      document.getElementById('uploadZone').innerHTML = `
        <div class="icon">&#128196;</div>
        <div class="text">Drag & drop your resume or click to browse</div>
        <div class="hint">Supports PDF and DOCX</div>`;
    }

    // Step 3: Persist both the slots array and the active slot index.
    // Also write 'profile' so the background service worker picks up the new active profile.
    await chrome.storage.local.set({
      profileSlots,
      activeProfileSlot: activeSlot,
      profile: profileSlots[activeSlot] || null  // null signals an empty slot to the background
    });
    updateSlotButtons();
    renderSlotState();
    showToast(`Switched to ${builder().displayName(slotMeta[activeSlot], activeSlot, !!profileSlots[activeSlot])}.`, 'good');
}

/**
 * "Save Name" button handler for the slot rename input.
 * Updates the slotNames array, persists it, and refreshes the slot buttons.
 */
document.getElementById('saveSlotNameBtn').addEventListener('click', async () => {
  const name = document.getElementById('slotNameInput').value.trim();
  if (!name || activeSlot === 0) return;
  // The meta is the name; slotNames is a mirror for older builds, never the other way round.
  slotMeta[activeSlot] = { ...(slotMeta[activeSlot] || {}), name };
  slotNames[activeSlot] = name;
  await chrome.storage.local.set({ slotMeta, slotNames });
  updateSlotButtons();
  showToast(`Renamed to ${name}.`, 'good');
});

/**
 * "Clear this slot" — empty a tailored slot and return it to Free.
 *
 * The master is refused: it is the resume every copy is made from, and the lock beside it exists for
 * the same reason. The slot keeps its number, so `SLOT 4 · Free` still says which slot was cleared.
 */
document.getElementById('clearSlotBtn')?.addEventListener('click', async () => {
  const B = builder();
  if (!B || activeSlot === 0) return;
  const label = B.displayName(slotMeta[activeSlot], activeSlot, !!profileSlots[activeSlot]);
  const confirmed = confirm(
    `Clear ${label}? The resume in it is deleted from this browser — its summary, experience and any`
    + ' review ticks go with it. The master is untouched. This cannot be undone.',
  );
  if (!confirmed) return;

  const out = B.clearSlot(profileSlots, slotMeta, activeSlot);
  profileSlots = out.profiles;
  slotMeta = out.meta;
  slotNames[activeSlot] = '';

  // The form must stop showing the resume that was just deleted.
  profileData = {
    name: '', email: '', phone: '', location: '', linkedin: '', website: '',
    summary: '', skills: [], experience: [], education: [], certifications: [], projects: [],
  };
  populateProfileForm();
  document.getElementById('uploadZone').innerHTML = `
    <div class="icon">&#128196;</div>
    <div class="text">Drag &amp; drop your resume or click to browse</div>
    <div class="hint">Supports PDF and DOCX</div>`;

  await chrome.storage.local.set({
    profileSlots,
    slotMeta,
    slotNames,
    profile: null,
  });
  updateSlotButtons();
  renderSlotState();
  showToast(`${label} cleared — it is Free again.`, 'warn');
});

/**
 * Copies the active profile into another slot, then switches to it.
 *
 * Why this exists: switching to an empty slot blanks the form, so starting a second
 * version from an existing profile previously meant retyping every field. Building a
 * tailored variant is the common case — same person, different emphasis — so the copy
 * is the starting point, not a blank page.
 *
 * The copy is a deep clone: editing the new slot afterwards never touches the original.
 */
document.getElementById('copySlotBtn').addEventListener('click', async () => {
  const targetSlot = parseInt(document.getElementById('copySlotTarget').value, 10);
  // Slot 0 is the master: a copy target list that offered it once did, and a user could replace the
  // resume every tailored copy is made from. It is refused here as well as left out of the list.
  if (Number.isNaN(targetSlot) || targetSlot === activeSlot || targetSlot === 0) return;

  // Snapshot first: the form may hold edits that were never saved to the slot.
  syncCurrentProfileFromForm();
  profileSlots[activeSlot] = JSON.parse(JSON.stringify(profileData));

  const targetLabel = builder() ? builder().displayName(slotMeta[targetSlot], targetSlot) : `Resume ${targetSlot + 1}`;
  if (profileSlots[targetSlot]) {
    const confirmed = confirm(
      `${targetLabel} already has a profile. Replace it with a copy of ` +
        `${builder().displayName(slotMeta[activeSlot], activeSlot)}? This cannot be undone.`,
    );
    if (!confirmed) return;
  }

  profileSlots = JMProfileSlots.copyProfileToSlot(profileSlots, activeSlot, targetSlot);
  await chrome.storage.local.set({ profileSlots });
  updateSlotButtons();

  // Switch to the copy so the next edit lands in the slot the user is about to work on.
  const targetButton = document.querySelector(`.profile-slot-btn[data-slot="${targetSlot}"]`);
  if (targetButton) targetButton.click();

  // A copy made by hand has no job attached, so it has no name. Suggest the job that was last
  // analysed — the usual reason to make a copy — and leave it selected so it can be typed over.
  if (!slotMeta[targetSlot] || !slotMeta[targetSlot].name) {
    const suggestion = await suggestSlotName();
    const input = document.getElementById('slotNameInput');
    if (suggestion && input) {
      input.value = suggestion;
      input.focus();
      input.select();
      showToast(`Copied to ${targetLabel}. Suggested name: ${suggestion} — press Rename to keep it.`, 'good');
      return;
    }
  }
  showToast(`Copied to ${targetLabel}. Edit it, then Save Profile.`, 'good');
});

// ─── Stats dashboard ──────────────────────────────────────────────────────────

/**
 * Computes and renders the stats dashboard by reading directly from
 * chrome.storage.local — specifically two keys:
 *
 *   jm_analysisCache  — Object keyed by URL, each value containing
 *                       { analysis: { matchScore, missingSkills, ... } }
 *   appliedJobs       — Array of applied-job records (used only for the count)
 *
 * Derived metrics:
 *   - Total jobs analyzed  (count of cache entries)
 *   - Total jobs applied   (length of appliedJobs array)
 *   - Average match score  (mean of all numeric matchScore values in cache)
 *   - Score distribution   (green >= 70, amber 45-69, red < 45)
 *   - Top missing skills   (aggregated across all cached analyses, top 8 by frequency)
 *
 * The skill frequency bars are rendered relative to the most-frequent missing
 * skill (which gets a 100% width bar; all others are proportional).
 */
async function renderStats() {
  const container = document.getElementById('statsContent');
  if (!container) return;
  container.innerHTML = '<p style="color:#94a3b8;text-align:center;padding:20px;">Loading\u2026</p>';
  try {
    // Read both storage keys in a single call for efficiency
    const result    = await chrome.storage.local.get(['jm_analysisCache', 'appliedJobs']);
    const cache     = result.jm_analysisCache || {};
    const applied   = result.appliedJobs || [];
    // Flatten the cache object into an array of analysis records
    const analyses  = Object.values(cache);

    // Extract all numeric matchScore values (skip entries where score is undefined)
    const scores    = analyses.map(a => a.analysis?.matchScore).filter(s => typeof s === 'number');
    // Arithmetic mean, rounded to the nearest integer
    const avgScore  = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
    // Color the average score using the same green/amber/red thresholds as the badge
    const scoreColor = avgScore === null ? '#94a3b8' : avgScore >= 70 ? '#059669' : avgScore >= 45 ? '#d97706' : '#dc2626';

    // Aggregate missing skills across all analyses into a frequency map
    const skillCounts = {};
    analyses.forEach(a => {
      (a.analysis?.missingSkills || []).forEach(s => {
        skillCounts[s] = (skillCounts[s] || 0) + 1;
      });
    });
    // Sort descending by frequency and take the top 8 for the chart
    const topMissing = Object.entries(skillCounts).sort((a, b) => b[1] - a[1]).slice(0, 8);

    if (analyses.length === 0) {
      container.innerHTML = '<p style="color:#94a3b8;text-align:center;padding:30px 0;">No jobs analyzed yet. Visit a job posting and click Analyze Job in the side panel.</p>';
      return;
    }

    // Count how many scores fall into each tier
    const green = scores.filter(s => s >= 70).length;
    const amber = scores.filter(s => s >= 45 && s < 70).length;
    const red   = scores.filter(s => s < 45).length;

    let html = `
      <div class="stats-grid">
        <div class="stat-card">
          <div class="stat-value">${analyses.length}</div>
          <div class="stat-label">Jobs Analyzed</div>
        </div>
        <div class="stat-card">
          <div class="stat-value">${applied.length}</div>
          <div class="stat-label">Jobs Applied</div>
        </div>
        <div class="stat-card">
          <div class="stat-value" style="color:${scoreColor}">${avgScore !== null ? avgScore + '%' : '\u2014'}</div>
          <div class="stat-label">Avg Match Score</div>
        </div>
      </div>`;

    if (scores.length > 0) {
      html += `
        <div class="stat-section-title">Score Distribution</div>
        <div class="score-dist">
          <div class="score-dist-bar" style="background:#d1fae5;color:#059669">${green}<small>Strong \u226570</small></div>
          <div class="score-dist-bar" style="background:#fef3c7;color:#92400e">${amber}<small>Good 45\u201369</small></div>
          <div class="score-dist-bar" style="background:#fee2e2;color:#dc2626">${red}<small>Low &lt;45</small></div>
        </div>`;
    }

    if (topMissing.length > 0) {
      // The most-frequent skill defines the 100% width; all others are proportional
      const maxCount = topMissing[0][1];
      html += `<div class="stat-section-title">Skills to Add to Your Resume</div>
        <p style="font-size:12px;color:#94a3b8;margin-bottom:12px;">Appears as missing across your analyzed jobs.</p>`;
      topMissing.forEach(([skill, count]) => {
        // Percentage relative to the highest-count skill for proportional bar widths
        const pct = Math.round((count / maxCount) * 100);
        html += `
          <div class="skill-freq-bar">
            <div class="skill-freq-name">${escapeHTML(skill)}</div>
            <div class="skill-freq-track"><div class="skill-freq-fill" style="width:${pct}%"></div></div>
            <div class="skill-freq-count">${count}x</div>
          </div>`;
      });
    }

    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<p style="color:#dc2626;">Error loading stats: ${escapeHTML(err.message)}</p>`;
  }
}

// ─── Hash navigation ──────────────────────────────────────────────────────────

/**
 * Reads the URL fragment (e.g. "#settings") and activates the matching tab.
 * Allows external pages (popup, options, notifications) to deep-link directly
 * into a specific section of the profile page.
 * Only acts on known tab names; unknown hashes are silently ignored.
 */
function handleHash() {
  const hash      = window.location.hash.replace('#', '');
  const validTabs = ['profile', 'qa', 'applied', 'stats', 'settings'];
  if (validTabs.includes(hash)) {
    // Deactivate all tabs and panels first
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    // Activate the target tab button and its content panel
    document.querySelector('[data-tab="' + hash + '"]').classList.add('active');
    document.getElementById('tab-' + hash).classList.add('active');
    refitTextareas(document.getElementById('tab-' + hash));
    // Lazy-load data for tabs that fetch it on demand
    if (hash === 'applied') loadAppliedJobs();
    if (hash === 'stats')   renderStats();
  }
}

// ─── Theme management ─────────────────────────────────────────────────────────

const THEME_ORDER_PROFILE = ['otomuzo', 'blue', 'dark', 'warm'];
const THEME_HEADER_COLORS = { otomuzo: '#14171c', blue: '#3b82f6', dark: '#1e3a5f', warm: '#d97706' };
const THEME_ICONS_PROFILE = { otomuzo: '\u00D8', blue: '\u2600\uFE0F', dark: '\uD83C\uDF19', warm: '\uD83C\uDF3B' };
const THEME_NAMES_PROFILE = { otomuzo: 'Otomuzo', blue: 'Ocean Blue', dark: 'Dark Mode', warm: 'Warm Amber' };
/** The house skin, and the default: no choice saved means Otomuzo, not a colour of the old build. */
const DEFAULT_THEME_PROFILE = 'otomuzo';

/**
 * Applies the given theme to the profile page body.
 * @param {string} theme - 'otomuzo', 'blue', 'dark', or 'warm'
 */
function applyProfileTheme(theme) {
  const chosen = THEME_ORDER_PROFILE.includes(theme) ? theme : DEFAULT_THEME_PROFILE;
  document.body.classList.remove('theme-otomuzo', 'theme-blue', 'theme-dark', 'theme-warm');
  // `blue` is the base palette in `:root`, so it needs no class; the other three are overrides.
  if (chosen !== 'blue') document.body.classList.add(`theme-${chosen}`);
  // Update the theme button indicator
  const btn = document.getElementById('profileThemeToggle');
  if (btn) {
    const nextIdx = (THEME_ORDER_PROFILE.indexOf(chosen) + 1) % THEME_ORDER_PROFILE.length;
    const nextTheme = THEME_ORDER_PROFILE[nextIdx];
    btn.textContent = THEME_ICONS_PROFILE[chosen] || THEME_ICONS_PROFILE[DEFAULT_THEME_PROFILE];
    btn.title = `Switch to ${THEME_NAMES_PROFILE[nextTheme]}`;
    btn.setAttribute('aria-label', `Theme: ${THEME_NAMES_PROFILE[chosen]} — switch to ${THEME_NAMES_PROFILE[nextTheme]}`);
  }
}

/**
 * Loads the saved theme from storage and applies it to the profile page.
 */
async function loadProfileTheme() {
  try {
    const result = await chrome.storage.local.get('jm_theme');
    applyProfileTheme(result.jm_theme || DEFAULT_THEME_PROFILE);
  } catch (e) { /* ignore */ }
}

/**
 * Cycles to the next theme, saves it, and applies it.
 */
let _profileCurrentTheme = DEFAULT_THEME_PROFILE;
document.getElementById('profileThemeToggle').addEventListener('click', async () => {
  const result = await chrome.storage.local.get('jm_theme');
  _profileCurrentTheme = result.jm_theme || DEFAULT_THEME_PROFILE;
  const idx = THEME_ORDER_PROFILE.indexOf(_profileCurrentTheme);
  const nextTheme = THEME_ORDER_PROFILE[(idx + 1) % THEME_ORDER_PROFILE.length];
  _profileCurrentTheme = nextTheme;
  try {
    await chrome.storage.local.set({ jm_theme: nextTheme });
  } catch (e) { /* ignore */ }
  applyProfileTheme(nextTheme);
});

/**
 * One theme, every surface. A theme switched in the side panel must repaint this page without a
 * reload, and a switch here must reach the panel — otherwise "Otomuzo across all pages" is only true
 * of the page the user happened to be looking at when they chose it.
 */
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.jm_theme) return;
    applyProfileTheme(changes.jm_theme.newValue || DEFAULT_THEME_PROFILE);
  });
} catch (e) { /* storage events are absent in a test harness; the page still loads its own theme */ }

// Load theme immediately on page load
loadProfileTheme();

// ─── Rewrite recommendations from the last analysed job ───────────────────────

/**
 * The last job analysis, as published by the side panel when the user pressed Analyze Job.
 *
 * Recommendations are advice about the CV the user is editing — what to add, cut or re-emphasise so it
 * answers that posting. They are shown only while three things hold:
 *   - a CV exists to advise about (a summary or an experience description with text in it),
 *   - the last analysis produced advice, and
 *   - the user has not hidden advice in AI Settings.
 * They are displayed *beside* the box and never written into it: the only path into the candidate's
 * words is the user pressing a rewrite button.
 */
let lastAnalysis = null;
let rewriteAdviceEnabled = true;
let adviceFloatingDismissed = false;

function hasCandidateText() {
  const summary = !!(profileData && String(profileData.summary || '').trim());
  const experience = !!(profileData && Array.isArray(profileData.experience)
    && profileData.experience.some(entry => String((entry && entry.description) || '').trim()));
  return summary || experience;
}

function adviceItems() {
  if (!rewriteAdviceEnabled || !lastAnalysis) return [];
  const items = Array.isArray(lastAnalysis.rewriteRecommendations) ? lastAnalysis.rewriteRecommendations : [];
  return hasCandidateText() ? items : [];
}

function adviceForSummary() {
  return adviceItems().filter(item => item.target === 'summary').map(item => item.advice);
}

/**
 * The advice that names this experience, matched on its own words — a job title or a company.
 *
 * The match is deliberately loose on spelling and deliberately strict on evidence: any significant word
 * of `about` may match, and advice that names nothing is attached to no experience at all, because
 * advice shown against the wrong job is worse than advice not shown.
 *
 * Placement is now exact — the analysis' own index, or the entry named in full — because matching on
 * shared words is what put one sentence above every entry whose title said "data" or "platform".
 */
function adviceForExperience(exp, index) {
  const match = window.JMAdviceMatch;
  if (!match) return [];
  return match.forExperience(adviceItems(), exp, index);
}

function firstAdvice(list) {
  // The whole item, not its sentence: the strip shows what the advice answers, and dropping to a
  // string here is how the gap and the evidence would silently disappear.
  return (Array.isArray(list) && list[0]) || null;
}

/**
 * One strip: the advice in the model's own words, and a button that puts the rewrite controls into
 * "use the recommendation" state. It does not rewrite by surprise — the user asked for the same
 * options as Rewrite with AI, so the prompt is filled, the checkbox ticked, and the decision left there.
 */
function adviceStrip(advice, textarea) {
  const item = advice && typeof advice === 'object' ? advice : { advice: String(advice || '') };
  const sentence = String(item.advice || '');
  const strip = document.createElement('div');
  strip.className = 'rw-advice-strip';
  const text = document.createElement('p');
  text.className = 'rw-advice-text';
  text.textContent = sentence; // model output is data, never markup
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-secondary btn-sm rw-advice-run';
  button.textContent = 'Rewrite using recommendation';
  button.addEventListener('click', () => {
    const bar = textarea && textarea.nextElementSibling;
    if (!bar || !bar.classList.contains('rewrite-bar')) return;
    const prompt = bar.querySelector('.rw-prompt');
    const box = bar.querySelector('.rw-use-rec-box');
    const wrap = bar.querySelector('.rw-use-rec');
    if (prompt) prompt.value = sentence;
    if (box) box.checked = true;
    if (wrap) wrap.style.display = '';
    bar.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (prompt) prompt.focus();
  });
  // What this advice answers, when the analysis said. It is the difference between "add a bullet" and
  // "add a bullet because the posting asks for the trade-off this entry does not show".
  strip.append(text);
  if (item.gap) {
    const gap = document.createElement('p');
    gap.className = 'rw-advice-gap';
    gap.textContent = `To match: ${item.gap}`;
    strip.appendChild(gap);
  }
  strip.appendChild(button);
  if (item.evidence) {
    const evidence = document.createElement('p');
    evidence.className = 'rw-advice-evidence';
    evidence.textContent = `Builds on what this entry already says: ${item.evidence}`;
    strip.appendChild(evidence);
  }
  return strip;
}

/** Place one strip above a box — before its label when it has one, so the advice reads first. */
function placeAdviceStrip(textarea, advice) {
  if (!textarea || !advice) return;
  const previous = textarea.previousElementSibling;
  const anchor = previous && previous.tagName === 'LABEL' ? previous : textarea;
  anchor.insertAdjacentElement('beforebegin', adviceStrip(advice, textarea));
}

/** Keep the "Use recommendation" checkbox in step with what is on screen. */
function syncAdviceBars() {
  const summaryBox = document.getElementById('pSummary');
  const summaryBar = summaryBox && summaryBox.nextElementSibling;
  if (summaryBar && summaryBar.classList.contains('rewrite-bar') && summaryBar.setAdvice) {
    summaryBar.setAdvice(firstAdvice(adviceForSummary()));
  }
  document.querySelectorAll('#experienceList .entry').forEach((entry, index) => {
    const exp = (profileData.experience || [])[index];
    const box = entry.querySelector('textarea[data-field="description"]');
    const bar = box && box.nextElementSibling;
    if (box && bar && bar.classList.contains('rewrite-bar') && bar.setAdvice) {
      bar.setAdvice(exp ? firstAdvice(adviceForExperience(exp, index)) : '');
    }
  });
}

/** Re-draw every strip. Idempotent, so any render can call it. */
function renderAdviceStrips() {
  document.querySelectorAll('.rw-advice-strip').forEach(node => node.remove());
  if (!adviceItems().length) return;
  const summaryBox = document.getElementById('pSummary');
  if (summaryBox) placeAdviceStrip(summaryBox, firstAdvice(adviceForSummary()));
  document.querySelectorAll('#experienceList .entry').forEach((entry, index) => {
    const exp = (profileData.experience || [])[index];
    const box = entry.querySelector('textarea[data-field="description"]');
    if (box && exp) placeAdviceStrip(box, firstAdvice(adviceForExperience(exp, index)));
  });
}

/**
 * The floating explainer: which job the advice is for, and that it applies to the resume being edited
 * rather than being part of it. Advice beside a box looks like the candidate's own words; this says
 * plainly that it is not.
 */
function renderAdviceFloat() {
  const existing = document.getElementById('rwAdviceFloat');
  const items = adviceItems();
  // Shown whenever an analysis exists for a CV — including when it brought no advice, because a page
  // that stays silent cannot tell the user whether the feature is missing or the model said nothing.
  const analysed = rewriteAdviceEnabled && !!lastAnalysis && hasCandidateText();
  if (!analysed || adviceFloatingDismissed) {
    if (existing) existing.remove();
    return;
  }
  const box = existing || document.createElement('aside');
  box.id = 'rwAdviceFloat';
  box.className = 'rw-advice-float';
  box.textContent = '';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'rw-advice-close';
  close.setAttribute('aria-label', 'Hide these suggestions for now');
  close.textContent = '\u00D7';
  close.addEventListener('click', () => { adviceFloatingDismissed = true; renderAdviceFloat(); });
  const heading = document.createElement('h5');
  heading.textContent = items.length ? 'Rewrite advice available' : 'No rewrite advice this time';
  const meta = document.createElement('p');
  meta.className = 'rw-advice-meta';
  // The advert, identified: role and employer, and the two dates kept apart. Advice shown beside a CV
  // belongs to one posting, and a title alone does not say which.
  const stamp = window.JMJobStamp
    ? window.JMJobStamp.jobStamp(lastAnalysis)
    : { primary: (lastAnalysis && lastAnalysis.title) || 'the last job you analysed', secondary: '' };
  meta.textContent = stamp.primary;
  const explainer = document.createElement('p');
  explainer.textContent = items.length
    ? 'The suggestions are for the resume you are editing now, and are never saved into it. ' +
      'They come from that analysis, not from your CV. Hide them in Settings \u2192 AI Configuration.'
    : 'That analysis came back without advice for your CV. Press Re-Analyze on the advert to ask again — ' +
      'a result cached before this build carries none. Hide this note in Settings \u2192 AI Configuration.';
  box.append(close, heading, meta);
  if (stamp.secondary) {
    const when = document.createElement('p');
    when.className = 'rw-advice-when';
    when.textContent = stamp.secondary;
    box.appendChild(when);
  }
  box.appendChild(explainer);
  // Advice aimed at the CV as a whole has no single box to sit above, so it is listed here rather
  // than dropped: a recommendation that names no section is still a recommendation.
  const everywhere = items.filter(item => item.target === 'cv');
  if (everywhere.length) {
    const list = document.createElement('ul');
    list.className = 'rw-advice-list';
    everywhere.forEach(item => {
      const line = document.createElement('li');
      line.textContent = item.advice;
      list.appendChild(line);
    });
    box.appendChild(list);
  }
  if (!existing) document.body.appendChild(box);
}

function renderAdvice() {
  renderAdviceStrips();
  renderAdviceFloat();
  syncAdviceBars();
}

/** Read the last analysis and the user's choice, then draw whatever is warranted. */
async function loadRewriteAdvice() {
  try {
    const stored = await chrome.storage.local.get(['jm_lastAnalysis', 'aiSettings']);
    lastAnalysis = stored.jm_lastAnalysis || null;
    const wanted = stored.aiSettings ? stored.aiSettings.showRewriteRecommendations : undefined;
    rewriteAdviceEnabled = wanted !== false; // absent means "not chosen yet", and the default is shown
    const toggle = document.getElementById('sShowRecs');
    if (toggle) toggle.checked = rewriteAdviceEnabled;
    renderAdvice();
  } catch (e) { /* no storage access: no advice, and the page still works */ }
}

// A new analysis, or a toggle changed in another tab, redraws what is on this page.
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.jm_lastAnalysis) {
      lastAnalysis = changes.jm_lastAnalysis.newValue || null;
      adviceFloatingDismissed = false;
      renderAdvice();
      // A new analysis re-proposes skills per entry, and re-states the gaps.
      if (typeof renderExperience === 'function') renderExperience();
      if (typeof renderMissingSkills === 'function') renderMissingSkills();
    }
    if (changes.aiSettings) {
      const wanted = changes.aiSettings.newValue ? changes.aiSettings.newValue.showRewriteRecommendations : undefined;
      rewriteAdviceEnabled = wanted !== false;
      renderAdvice();
    }
  });
} catch (e) { /* storage events absent: the page loads its own copy once */ }

/** The AI Settings checkbox. It takes effect immediately and is stored where the other settings are. */
const showRecToggle = document.getElementById('sShowRecs');
if (showRecToggle) {
  showRecToggle.addEventListener('change', async () => {
    rewriteAdviceEnabled = showRecToggle.checked;
    adviceFloatingDismissed = false;
    try {
      const stored = await chrome.storage.local.get('aiSettings');
      await chrome.storage.local.set({
        aiSettings: { ...(stored.aiSettings || {}), showRewriteRecommendations: rewriteAdviceEnabled },
      });
    } catch (e) { /* the checkbox still hides them for this page */ }
    renderAdvice();
  });
}

loadRewriteAdvice();

// ─── Auto-fitting description boxes ───────────────────────────────────────────

/**
 * A description box that fits its content, and keeps fitting as the user types.
 *
 * He asked for a box that grows with what is in it but that he can still shrink — so a manual drag is
 * a **floor**, not a one-time size: the box never drops below what he dragged it to, and still grows
 * when the text passes that. A box that ignored the drag would undo his choice on the next keystroke;
 * a box that obeyed only the drag would clip a paragraph he is writing.
 */
const AUTOFIT_MIN = 80;

function fitTextarea(area) {
  if (!area || area.tagName !== 'TEXTAREA') return;
  // A box in a hidden tab measures 0 and would be fitted to its minimum; it is fitted when the tab is
  // shown instead, because a wrong height recorded now would look like a deliberate size later.
  if (!area.offsetParent) return;
  const floor = Math.max(Number(area.dataset.floorHeight || 0), AUTOFIT_MIN);
  area.style.height = 'auto';
  const content = area.scrollHeight + 2;
  const next = Math.max(content, floor);
  area.style.height = `${next}px`;
  area.dataset.fitHeight = String(next);
}

/**
 * Re-fit every box under `root`.
 *
 * Needed wherever text arrives **without an input event** — a saved profile being painted into the form,
 * a tab being shown, a rewrite writing its result back. `textarea.value = x` notifies nobody, so the
 * summary and any box filled by code kept the height it had while empty.
 */
function refitTextareas(root) {
  ((root || document).querySelectorAll ? (root || document) : document).querySelectorAll('textarea').forEach(fitTextarea);
}

function watchTextarea(area) {
  if (!area || area.tagName !== 'TEXTAREA' || area.dataset.autofit === '1') return;
  area.dataset.autofit = '1';
  fitTextarea(area);
  area.addEventListener('input', () => fitTextarea(area));
  // A drag on the resize corner records a new floor; the fit then grows from there.
  area.addEventListener('mouseup', () => {
    const fitted = Number(area.dataset.fitHeight || 0);
    if (fitted && Math.abs(area.offsetHeight - fitted) > 4) {
      area.dataset.floorHeight = String(area.offsetHeight);
      area.dataset.fitHeight = String(area.offsetHeight);
    }
  });
}

function watchAllTextareas(root) {
  (root || document).querySelectorAll('textarea').forEach(watchTextarea);
}

// Rows are rendered when a profile loads and when an experience, education or project is added, so the
// observer is what makes this apply to boxes that did not exist when the page opened.
try {
  const textareaObserver = new MutationObserver(records => {
    for (const record of records) {
      record.addedNodes.forEach(node => {
        if (node.nodeType !== 1) return;
        if (node.tagName === 'TEXTAREA') watchTextarea(node);
        else if (node.querySelectorAll) node.querySelectorAll('textarea').forEach(watchTextarea);
      });
    }
  });
  textareaObserver.observe(document.body, { childList: true, subtree: true });
} catch (e) { /* no MutationObserver: the boxes below still fit once */ }

// ─── Entry point ─────────────────────────────────────────────────────────────

// Kick off data loading and form population
init();
// The boxes that exist in the markup fit now; rows rendered by `init()` are caught as they appear.
watchAllTextareas();

// Handle any fragment present in the initial URL (e.g. arriving via a link)
handleHash();

// Re-run handleHash whenever the fragment changes without a full page navigation
window.addEventListener('hashchange', handleHash);

// Summary rewrite controls — attached once; the element is static in profile.html.
attachRewriteBar(
  document.getElementById('pSummary'),
  'summary',
  'summary',
  () => ({ role: profileData.currentTitle || '', name: profileData.name || '' }),
  text => { profileData.summary = text; },
  // The summary carries its own advice, aimed at the box by the analysis rather than inferred here.
  () => firstAdvice(adviceForSummary()),
);
