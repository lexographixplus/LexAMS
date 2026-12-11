import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { normalizeReportTemplate } from '../shared/reporting.js';
import { buildTemplateFromDocx, readDocxTemplate } from '../src/lib/docxImport.js';
import { buildActivityReportDocx } from '../src/lib/docxReport.js';

const STYLES = '<w:styles><w:style w:styleId="Titre1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Titre2"><w:name w:val="heading 2"/></w:style><w:style w:styleId="House"><w:name w:val="House heading"/><w:basedOn w:val="Titre1"/></w:style><w:style w:styleId="Title"><w:name w:val="Title"/></w:style><w:style w:styleId="TOC1"><w:name w:val="toc 1"/></w:style></w:styles>';
const p = (text, style, extra = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const bold = text => `<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r></w:p>`;
const docx = (body, styles = STYLES) => zipSync({
  'word/document.xml': strToU8(`<?xml version="1.0"?><w:document><w:body>${body}<w:sectPr/></w:body></w:document>`),
  'word/styles.xml': strToU8(styles),
});
const read = (body, name) => readDocxTemplate(docx(body), name);

test('Word headings become sections and the text below becomes starter text', () => {
  const source = read([
    p('Donor report', 'Title'), p('Background 1', 'TOC1'),
    p('1. Background &amp; context', 'Titre1'), p('First paragraph.'), p('Second paragraph.'),
    p('2026 results', 'House'), p('One', '', '<w:numPr><w:numId w:val="3"/></w:numPr>'), p('Two', '', '<w:numPr><w:numId w:val="3"/></w:numPr>'),
    p('[Describe what changed]'), p('Detail', 'Titre2'), p('More.'),
  ].join(''), 'file.docx');
  assert.equal(source.name, 'Donor report');
  assert.equal(source.hasSubheadings, true);

  const { template, warnings } = buildTemplateFromDocx(source);
  assert.deepEqual(template.sections.map(item => item.title), ['Background & context', '2026 results']);
  assert.equal(template.sections[0].starter_text, 'First paragraph.\n\nSecond paragraph.');
  assert.equal(template.sections[1].starter_text, '• One\n• Two\n\nDetail\n\nMore.');
  assert.equal(template.sections[1].instructions, 'Describe what changed');
  assert.deepEqual(warnings, []);
  assert.equal(normalizeReportTemplate(template).sections.length, 2);

  assert.equal(buildTemplateFromDocx(source, { includeSubheadings: true }).template.sections.length, 3);
  const guided = buildTemplateFromDocx(source, { textAs: 'instructions' }).template.sections[0];
  assert.equal(guided.starter_text, '');
  assert.match(guided.instructions, /First paragraph/);
});

test('one opening heading above the rest is the title, and headings inside tables count', () => {
  const source = read(p('Project report', 'Titre1') + p('Intro.') + p('Summary', 'Titre2')
    + `<w:tbl><w:tr><w:tc>${p('Budget', 'Titre2')}</w:tc><w:tc>${p('Spent')}</w:tc></w:tr></w:tbl>`
    + `<w:tbl><w:tr><w:tc>${p('Item')}</w:tc><w:tc>${p('Cost')}</w:tc></w:tr></w:tbl>`);
  const { template, warnings } = buildTemplateFromDocx(source);
  assert.equal(template.name, 'Project report');
  assert.deepEqual(template.sections.map(item => item.title), ['Summary', 'Budget']);
  assert.equal(template.sections[1].starter_text, 'Spent\n\nItem | Cost');
  assert.match(warnings.join(), /before the first section/);
});

test('deleted text, tables of contents and pictures stay out of the template', () => {
  const source = read(`<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent>${p('Contents', 'Titre1')}</w:sdtContent></w:sdt>`
    + p('Scope', 'Titre1') + '<w:p><w:del><w:r><w:t>old</w:t></w:r></w:del><w:ins><w:r><w:t>new</w:t></w:r></w:ins></w:p><w:p><w:r><w:drawing><w:t>box</w:t></w:drawing></w:r></w:p>');
  const { template, warnings } = buildTemplateFromDocx(source);
  assert.deepEqual(template.sections.map(item => [item.title, item.starter_text]), [['Scope', 'new']]);
  assert.match(warnings.join(), /Pictures/);
});

test('documents without heading styles fall back to bold lines or explain what to do', () => {
  const source = read(bold('Findings') + p('Text.') + bold('Next steps'), 'My_form.docx');
  const { template, warnings } = buildTemplateFromDocx(source);
  assert.equal(template.name, 'My form');
  assert.deepEqual(template.sections.map(item => item.title), ['Findings', 'Next steps']);
  assert.match(warnings.join(), /bold lines/);
  assert.throws(() => read(p('Only text.')), /No headings/);
});

test('long templates are cut to the limits with a warning', () => {
  const body = Array.from({ length: 32 }, (_, index) => p(`Part ${index}`, 'Titre1')).join('') ;
  const { template, warnings } = buildTemplateFromDocx(read(body));
  assert.equal(normalizeReportTemplate(template).sections.length, 30);
  assert.match(warnings.join(), /last 2 of 32/);
  const long = buildTemplateFromDocx(read(p('A', 'Titre1') + p('x'.repeat(2000))), { textAs: 'instructions' });
  assert.equal(long.template.sections[0].instructions.length, 1500);
  assert.match(long.warnings.join(), /shortened/);
});

test('files that are not Word documents are refused clearly', () => {
  assert.throws(() => readDocxTemplate(strToU8('hello')), /could not be read/);
  assert.throws(() => readDocxTemplate(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])), /older \.doc/);
  assert.throws(() => readDocxTemplate(zipSync({ 'xl/workbook.xml': strToU8('<a/>') })), /not a Word document/);
});

const report = {
  title: 'Q1 <Report> & review', status: 'in_review', author_name: 'A', reporting_period_start: '2026-01-01',
  sections: [
    { title: 'Summary', section_type: 'manual', content_text: 'Opening.\n\n• Point one\n- Point two\u0007' },
    { title: 'Attendance', section_type: 'linked', visualization: 'auto', source_payload: { available: true, type: 'attendance', label: 'Attendance', summary: { rate: 87, present: 11, late: 2, absent: 2 }, breakdown: [{ label: 'present', value: 11 }] } },
    { title: 'Sessions', section_type: 'hybrid', visualization: 'table', source_payload: { available: true, type: 'sessions', label: 'Sessions', summary: { total: 25 }, records: Array.from({ length: 25 }, (_, index) => ({ title: `Session ${index}`, status: 'ready' })) } },
    { title: 'Budget', section_type: 'linked', source_payload: { available: false, label: 'Budget' } },
  ],
};

test('a report exports as Word with its text, figures and escaped characters', () => {
  const bytes = buildActivityReportDocx({ report, activity: { title: 'Course' }, organization: { name: 'Org' } });
  const xml = strFromU8(unzipSync(bytes)['word/document.xml']);
  assert.match(xml, /Q1 &lt;Report&gt; &amp; review/);
  assert.match(xml, /87%/);
  assert.match(xml, /Showing 20 of 25 records/);
  assert.match(xml, /No verified budget yet/);
  assert.equal(xml.includes('Session 20'), false);
  assert.equal(xml.includes('\u0007'), false);
  assert.equal(unzipSync(bytes)['word/media/logo.png'], undefined);
  assert.ok(unzipSync(buildActivityReportDocx({ report, logo: { bytes: new Uint8Array([1]), width: 400, height: 100 } }))['word/media/logo.png']);
});

test('an exported report can be imported again as a template', () => {
  const source = readDocxTemplate(buildActivityReportDocx({ report, activity: {}, organization: {} }));
  const { template } = buildTemplateFromDocx(source);
  assert.equal(template.name, report.title);
  assert.deepEqual(template.sections.map(item => item.title), ['Summary', 'Attendance', 'Sessions', 'Budget']);
  assert.match(template.sections[0].starter_text, /• Point one\n• Point two/);
});
