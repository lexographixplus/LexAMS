import { strToU8, zipSync } from 'fflate';
import { metricsFor, number, sourceView, tableFor, titleCase } from './reportSourceData.js';

const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const NAMESPACES = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const NAVY = '002B54';
const BLUE = '0E4C8F';
const MUTED = '5B6B7C';
const BORDER = 'D5DEE8';
const PAGE_WIDTH = 9026;
const EMU_PER_PIXEL = 9525;
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function xml(value) {
  return String(value ?? '')
    // Word refuses to open a file that contains control characters.
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/\p{Surrogate}/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function prettyDate(value) {
  if (!value) return 'Not set';
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}

function run(text, properties = '') {
  const content = String(text ?? '').split(/\r?\n/).map(line => `<w:t xml:space="preserve">${xml(line)}</w:t>`).join('<w:br/>');
  return `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ''}${content}</w:r>`;
}

function paragraph(text, { style, bullet = false, runProperties = '' } = {}) {
  const properties = `${style ? `<w:pStyle w:val="${style}"/>` : ''}${bullet ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ''}`;
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ''}${run(text, runProperties)}</w:p>`;
}

function narrative(text) {
  return String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const bullet = line.match(/^[•*–-]\s+(.*)$/);
    return bullet ? paragraph(bullet[1], { bullet: true }) : paragraph(line);
  }).join('');
}

function table(rows, { header = false, labelColumn = false } = {}) {
  const columns = Math.max(...rows.map(row => row.length));
  const width = Math.floor(PAGE_WIDTH / columns);
  const body = rows.map((row, rowIndex) => {
    const heading = header && rowIndex === 0;
    const cells = row.map((value, columnIndex) => {
      const strong = heading || (labelColumn && columnIndex === 0);
      const style = `<w:tcW w:w="${width}" w:type="dxa"/>${strong ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF4FA"/>' : ''}`;
      return `<w:tc><w:tcPr>${style}</w:tcPr>${paragraph(value ?? '—', { style: 'TableText', runProperties: strong ? `<w:b/><w:color w:val="${NAVY}"/>` : '' })}</w:tc>`;
    }).join('');
    return `<w:tr><w:trPr><w:cantSplit/>${heading ? '<w:tblHeader/>' : ''}</w:trPr>${cells}</w:tr>`;
  }).join('');
  return `<w:tbl><w:tblPr><w:tblStyle w:val="ReportTable"/><w:tblW w:w="${width * columns}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(columns)}</w:tblGrid>${body}</w:tbl>${paragraph('', { style: 'TableGap' })}`;
}

function sourceData(source, visualization) {
  if (!source?.available) return paragraph(`No verified ${source?.label?.toLowerCase() || 'source data'} yet.`, { style: 'Note' });
  const view = sourceView(source, visualization);
  if (view === 'none') return '';

  const parts = [];
  const metrics = metricsFor(source);
  if (metrics.length) parts.push(table([metrics.map(([label]) => label), metrics.map(([, value]) => value ?? '—')], { header: true }));

  if (source.type === 'journal' && view === 'summary') {
    (source.records || []).slice(0, 5).forEach(record => {
      parts.push(paragraph(`${record.date || ''}${record.periodEnd ? `–${record.periodEnd}` : ''}`, { runProperties: `<w:b/><w:color w:val="${BLUE}"/>` }), paragraph(record.progress));
      [['Achievement', record.achievements], ['Challenge', record.challenges], ['Lesson', record.lessons]].forEach(([label, value]) => {
        if (value) parts.push(`<w:p>${run(`${label}: `, '<w:b/>')}${run(value)}</w:p>`);
      });
    });
  } else if (view === 'bars') {
    const rows = (source.breakdown || []).filter(item => Number.isFinite(Number(item.value)));
    if (rows.length) parts.push(table([[source.label, 'Value'], ...rows.map(item => [titleCase(item.label), number(item.value)])], { header: true }));
  } else if (view === 'table') {
    const { columns, rows } = tableFor(source);
    if (rows.length) parts.push(table([columns, ...rows.slice(0, 20)], { header: true }));
    if (rows.length > 20) parts.push(paragraph(`Showing 20 of ${rows.length} records.`, { style: 'Note' }));
  } else if (source.type === 'activity_details' && source.summary?.description) {
    parts.push(narrative(source.summary.description));
  }
  return parts.join('');
}

function logoXml(logo) {
  const scale = Math.min(1, 200 / logo.width, 70 / logo.height);
  const cx = Math.max(1, Math.round(logo.width * scale * EMU_PER_PIXEL));
  const cy = Math.max(1, Math.round(logo.height * scale * EMU_PER_PIXEL));
  return `<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Logo" descr="Organisation logo"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId5"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

function documentXml({ report, activity, organization, logo }) {
  const cover = [
    logo ? logoXml(logo) : '',
    paragraph(organization?.name || 'LexAMS organisation', { style: 'Organisation' }),
    paragraph(report.title, { style: 'Title' }),
    paragraph(activity?.title || '', { style: 'Subtitle' }),
    table([
      ['Reporting period', `${prettyDate(report.reporting_period_start)} – ${prettyDate(report.reporting_period_end)}`],
      ['Prepared by', report.author_name || 'Organisation team'],
      ['Status', titleCase(report.status || 'draft')],
      ['Last updated', prettyDate(report.updated_at)],
    ], { labelColumn: true }),
  ].join('');
  const sections = report.sections.map((section, index) => {
    const linked = ['linked', 'hybrid'].includes(section.section_type);
    const text = section.content_text
      ? narrative(section.content_text)
      : section.section_type === 'linked' ? '' : paragraph('This section has not yet been completed.', { style: 'Note' });
    return paragraph(`${index + 1}. ${section.title}`, { style: 'Heading1' }) + text + (linked ? sourceData(section.source_payload, section.visualization) : '');
  }).join('');
  return `${XML_HEADER}<w:document ${NAMESPACES}><w:body>${cover}${sections}<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

function footerXml(organization) {
  const field = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  return `${XML_HEADER}<w:ftr ${NAMESPACES}><w:p><w:pPr><w:pStyle w:val="Footer"/><w:tabs><w:tab w:val="right" w:pos="${PAGE_WIDTH}"/></w:tabs></w:pPr>${run(organization?.name || 'LexAMS organisation')}<w:r><w:tab/></w:r>${field}</w:p></w:ftr>`;
}

const paragraphStyle = (id, name, spacing, properties, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${extra}<w:qFormat/><w:pPr>${spacing}</w:pPr><w:rPr>${properties}</w:rPr></w:style>`;
const tableBorder = side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${BORDER}"/>`;

const STYLES = `${XML_HEADER}<w:styles ${NAMESPACES}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>${
  paragraphStyle('Title', 'Title', '<w:spacing w:before="120" w:after="80" w:line="240" w:lineRule="auto"/>', `<w:b/><w:color w:val="${NAVY}"/><w:sz w:val="48"/><w:szCs w:val="48"/>`)
}${paragraphStyle('Subtitle', 'Subtitle', '<w:spacing w:after="280"/>', `<w:color w:val="${MUTED}"/><w:sz w:val="28"/><w:szCs w:val="28"/>`)
}${paragraphStyle('Organisation', 'Organisation', '<w:spacing w:after="60"/>', `<w:b/><w:color w:val="${BLUE}"/><w:sz w:val="24"/><w:szCs w:val="24"/>`)
}${paragraphStyle('Heading1', 'heading 1', '<w:keepNext/><w:keepLines/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/>', `<w:b/><w:color w:val="${NAVY}"/><w:sz w:val="30"/><w:szCs w:val="30"/>`, '<w:next w:val="Normal"/>')
}${paragraphStyle('Note', 'Report Note', '', `<w:i/><w:color w:val="${MUTED}"/>`)
}${paragraphStyle('TableText', 'Report Table Text', '<w:spacing w:before="50" w:after="50" w:line="240" w:lineRule="auto"/>', '<w:sz w:val="20"/><w:szCs w:val="20"/>')
}${paragraphStyle('TableGap', 'Report Table Gap', '<w:spacing w:after="0" w:line="160" w:lineRule="exact"/>', '<w:sz w:val="8"/>')
}${paragraphStyle('Footer', 'footer', '<w:spacing w:after="0"/>', `<w:color w:val="${MUTED}"/><w:sz w:val="18"/><w:szCs w:val="18"/>`)
}<w:style w:type="table" w:styleId="ReportTable"><w:name w:val="Report Table"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(tableBorder).join('')}</w:tblBorders></w:tblPr></w:style></w:styles>`;

const NUMBERING = `${XML_HEADER}<w:numbering ${NAMESPACES}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

const relationships = items => `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('')}</Relationships>`;
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml';

export function buildActivityReportDocx({ report, activity, organization, logo = null }) {
  const files = {
    '[Content_Types].xml': strToU8(`${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="${WORD_TYPE}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${WORD_TYPE}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${WORD_TYPE}.numbering+xml"/><Override PartName="/word/footer1.xml" ContentType="${WORD_TYPE}.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`),
    '_rels/.rels': strToU8(relationships([
      ['rId1', `${OFFICE}/officeDocument`, 'word/document.xml'],
      ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'],
    ])),
    'docProps/core.xml': strToU8(`${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(report.title)}</dc:title><dc:creator>${xml(report.author_name || organization?.name || '')}</dc:creator></cp:coreProperties>`),
    'word/document.xml': strToU8(documentXml({ report, activity, organization, logo })),
    'word/styles.xml': strToU8(STYLES),
    'word/numbering.xml': strToU8(NUMBERING),
    'word/footer1.xml': strToU8(footerXml(organization)),
    'word/_rels/document.xml.rels': strToU8(relationships([
      ['rId1', `${OFFICE}/styles`, 'styles.xml'],
      ['rId2', `${OFFICE}/numbering`, 'numbering.xml'],
      ['rId3', `${OFFICE}/footer`, 'footer1.xml'],
      ...(logo ? [['rId5', `${OFFICE}/image`, 'media/logo.png']] : []),
    ])),
  };
  if (logo) files['word/media/logo.png'] = logo.bytes;
  return zipSync(files, { level: 6 });
}

// Word cannot show WebP in older versions, so every logo is converted to PNG.
async function loadLogo(url) {
  if (!url) return null;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const bitmap = await createImageBitmap(await response.blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return blob && { bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
  } catch {
    return null;
  }
}

export async function downloadActivityReportDocx({ report, activity, organization }) {
  const bytes = buildActivityReportDocx({ report, activity, organization, logo: await loadLogo(organization?.logo_url) });
  const url = URL.createObjectURL(new Blob([bytes], { type: MIME }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${String(report.title || 'Activity report').replace(/[\\/:*?"<>|]+/g, '-').trim()}.docx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
