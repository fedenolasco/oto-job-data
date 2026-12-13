/**
 * Pure builder for the OOXML parts of a generated CV `.docx`.
 *
 * Same contract as `coverLetterDocx.mjs`: a map of { zipPath: xml } that the service worker zips with
 * JSZip. No chrome.*, no JSZip here — so the whole document can be asserted in plain Node.
 *
 * The document is a rendering of `cvLayout.buildCvModel`, so it cannot contain a claim the CV page
 * does not draw: same roles, same tag lines, same earlier-roles block, same lime rule — and lime stays
 * a border and a marker, never text, exactly as the house CV requires.
 *
 * Page geometry is A4: 11906 × 16838 twips, 20 mm margins (1134 twips) — not the US Letter of the
 * cover letter, because a CV is read against the house document.
 */

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const INK = '101418';
const SLATE = '526478';
const LIME = 'BFDB70';

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function runsToXml(runs) {
  return runs.map(run => {
    const props = [];
    if (run.bold) props.push('<w:b/>');
    if (run.italic) props.push('<w:i/>');
    if (run.size) props.push(`<w:sz w:val="${run.size}"/><w:szCs w:val="${run.size}"/>`);
    if (run.color) props.push(`<w:color w:val="${run.color}"/>`);
    if (run.font) props.push(`<w:rFonts w:ascii="${run.font}" w:hAnsi="${run.font}"/>`);
    const rPr = props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
    const segments = String(run.text == null ? '' : run.text).split('\n');
    const inner = segments
      .map((segment, i) => `${i === 0 ? '' : '<w:br/>'}<w:t xml:space="preserve">${escapeXml(segment)}</w:t>`)
      .join('');
    return `<w:r>${rPr}${inner}</w:r>`;
  }).join('');
}

function para(runs, { after = 0, before = 0, line = 0, border = '', keepNext = false } = {}) {
  const props = [];
  if (before || after || line) {
    const parts = [`w:before="${before}"`, `w:after="${after}"`];
    if (line) parts.push(`w:line="${line}" w:lineRule="auto"`);
    props.push(`<w:spacing ${parts.join(' ')}/>`);
  }
  if (border) props.push(border);
  if (keepNext) props.push('<w:keepNext/>');
  const pPr = props.length ? `<w:pPr>${props.join('')}</w:pPr>` : '';
  return `<w:p>${pPr}${runsToXml(runs)}</w:p>`;
}

/** A lime rule under the header: a paragraph border, not text — the house rule. */
const LIME_RULE = `<w:pBdr><w:bottom w:val="single" w:sz="12" w:space="4" w:color="${LIME}"/></w:pBdr>`;

function sectionLabel(text) {
  return para([{ text: String(text).toUpperCase(), bold: true, size: 17, color: SLATE }], { before: 260, after: 90, keepNext: true });
}

/**
 * @param {object} model the shape `cvLayout.buildCvModel` returns
 * @returns {Record<string, string>} the OOXML parts
 */
export function buildCvDocxParts(model) {
  const m = model || {};
  const body = [];

  if (m.name) body.push(para([{ text: m.name, bold: true, size: 40, color: INK }], { after: 40 }));
  if (m.currentTitle) body.push(para([{ text: m.currentTitle, size: 22, color: SLATE }], { after: 40 }));
  if (Array.isArray(m.contact) && m.contact.length) {
    body.push(para([{ text: m.contact.join(' · '), size: 18, color: SLATE }], { after: 120, border: LIME_RULE }));
  }

  if (m.summary) {
    body.push(sectionLabel('Profile'));
    body.push(para([{ text: m.summary, size: 20, color: INK }], { after: 120, line: 276 }));
  }

  if (Array.isArray(m.roles) && m.roles.length) {
    body.push(sectionLabel('Experience'));
    m.roles.forEach(role => {
      const head = [{ text: role.title, bold: true, size: 21, color: INK }];
      if (role.dates) head.push({ text: `   ${role.dates}`, size: 18, color: SLATE });
      body.push(para(head, { after: 20, keepNext: true }));
      if (role.company) body.push(para([{ text: role.company, italic: true, size: 19, color: SLATE }], { after: 40, keepNext: true }));
      if (role.description) body.push(para([{ text: role.description, size: 20, color: INK }], { after: 60, line: 276 }));
      if (Array.isArray(role.skills) && role.skills.length) {
        // The tag line: the skills this role claims, in slate — never lime, which is a fill here too.
        body.push(para([{ text: role.skills.join('  ·  '), size: 18, color: SLATE }], { after: 140 }));
      } else {
        body.push(para([{ text: '' }], { after: 60 }));
      }
    });
  }

  if (Array.isArray(m.earlyRoles) && m.earlyRoles.length) {
    body.push(sectionLabel('Earlier Roles'));
    m.earlyRoles.forEach(role => {
      const text = [role.title, role.company].filter(Boolean).join(', ');
      body.push(para([
        { text: role.dates ? `${role.dates}   ` : '', size: 19, color: SLATE },
        { text, size: 19, color: INK },
      ], { after: 20 }));
    });
  }

  if (Array.isArray(m.education) && m.education.length) {
    body.push(sectionLabel('Education'));
    m.education.forEach(item => {
      body.push(para([
        { text: item.degree || '', bold: true, size: 20, color: INK },
        { text: [item.school, item.dates].filter(Boolean).map(part => ` — ${part}`).join(''), size: 19, color: SLATE },
      ], { after: 40 }));
    });
  }

  if (Array.isArray(m.certifications) && m.certifications.length) {
    body.push(sectionLabel('Certifications'));
    m.certifications.forEach(cert => body.push(para([{ text: cert, size: 19, color: INK }], { after: 20 })));
  }

  if (Array.isArray(m.skills) && m.skills.length) {
    body.push(sectionLabel('Skills'));
    body.push(para([{ text: m.skills.join('  ·  '), size: 19, color: INK }], { after: 0 }));
  }

  const documentXml = XML_DECL +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:body>' +
        body.join('') +
        '<w:sectPr>' +
          // A4, 20 mm margins — the house CV's page, not US Letter.
          '<w:pgSz w:w="11906" w:h="16838"/>' +
          '<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/>' +
        '</w:sectPr>' +
      '</w:body>' +
    '</w:document>';

  const contentTypesXml = XML_DECL +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const rootRelsXml = XML_DECL +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  return {
    '[Content_Types].xml': contentTypesXml,
    '_rels/.rels': rootRelsXml,
    'word/_rels/document.xml.rels': XML_DECL + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>',
    'word/document.xml': documentXml,
  };
}
