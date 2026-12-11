import { strFromU8, unzipSync } from 'fflate';

export const MAX_DOCX_BYTES = 10 * 1024 * 1024;
const MAX_XML_BYTES = 25 * 1024 * 1024;
const MAX_SECTIONS = 30;
const MAX_TITLE = 140;
const MAX_STARTER_TEXT = 20000;
const MAX_INSTRUCTIONS = 1500;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (match, entity) => {
    if (entity[0] !== '#') return ENTITIES[entity] ?? match;
    const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

const localName = name => name.slice(name.indexOf(':') + 1);

// A small reader for Word's XML. Names lose their prefix, so w:p is read as p.
function parseXml(xml) {
  const root = { name: '', attrs: {}, children: [] };
  const stack = [root];
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/)?([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?>|([^<]+)/g;
  let match;
  while ((match = token.exec(xml))) {
    const [, cdata, closing, name, attributes, selfClosing, text] = match;
    const parent = stack[stack.length - 1];
    if (cdata !== undefined) parent.children.push(cdata);
    else if (text !== undefined) parent.children.push(decodeEntities(text));
    else if (name && closing) { if (stack.length > 1) stack.pop(); }
    else if (name) {
      const node = { name: localName(name), attrs: {}, children: [] };
      for (const [, key, , double, single] of attributes.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
        node.attrs[localName(key)] = decodeEntities(double ?? single ?? '');
      }
      parent.children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  return root;
}

const child = (node, name) => node?.children.find(item => item.name === name);
const path = (node, ...names) => names.reduce((current, name) => child(current, name), node);
const elements = (node, name) => (node?.children || []).filter(item => item.name === name);

function readStyles(xml) {
  const styles = new Map();
  if (!xml) return styles;
  elements(child(parseXml(xml), 'styles'), 'style').forEach(style => {
    styles.set(style.attrs.styleId, {
      name: (child(style, 'name')?.attrs.val || '').toLowerCase(),
      basedOn: child(style, 'basedOn')?.attrs.val,
      outline: path(style, 'pPr', 'outlineLvl')?.attrs.val,
      bold: isOn(path(style, 'rPr', 'b')),
    });
  });
  return styles;
}

function isOn(node) {
  return Boolean(node) && !['0', 'false', 'off'].includes(node.attrs.val);
}

function describeStyle(styles, styleId) {
  const result = { kind: 'text', level: null, bold: false };
  const seen = new Set();
  for (let id = styleId; id && !seen.has(id); id = styles.get(id)?.basedOn) {
    seen.add(id);
    const style = styles.get(id);
    if (!style) break;
    if (style.bold) result.bold = true;
    if (result.kind !== 'text') continue;
    const heading = style.name.match(/^heading ([1-9])$/);
    if (heading) Object.assign(result, { kind: 'heading', level: Number(heading[1]) });
    else if (style.name === 'title') result.kind = 'title';
    else if (style.name === 'subtitle') result.kind = 'subtitle';
    else if (/^toc( |heading|$)/.test(style.name)) result.kind = 'skip';
    else if (style.outline !== undefined && Number(style.outline) < 9) Object.assign(result, { kind: 'heading', level: Number(style.outline) + 1 });
  }
  return result;
}

// Deleted text, field codes, pictures and text boxes are not part of the body text.
const IGNORED = new Set(['del', 'moveFrom', 'instrText', 'delText', 'drawing', 'pict', 'object', 'Fallback', 'pPr', 'rPr']);

function readParagraph(node, styles, report) {
  let text = '';
  let letters = 0;
  let boldLetters = 0;
  const properties = child(node, 'pPr');
  const style = describeStyle(styles, child(properties, 'pStyle')?.attrs.val);

  (function walk(current, bold) {
    current.children.forEach(item => {
      if (typeof item === 'string') return;
      if (['drawing', 'pict', 'object'].includes(item.name)) report.pictures += 1;
      if (IGNORED.has(item.name)) return;
      if (item.name === 't') {
        const value = item.children.filter(part => typeof part === 'string').join('');
        text += value;
        const size = value.trim().length;
        letters += size;
        if (bold) boldLetters += size;
      } else if (item.name === 'tab') text += ' ';
      else if (item.name === 'br' || item.name === 'cr') text += '\n';
      else if (item.name === 'noBreakHyphen') text += '-';
      else if (item.name === 'r') {
        const setting = path(item, 'rPr', 'b');
        walk(item, setting ? isOn(setting) : style.bold);
      } else walk(item, bold);
    });
  })(node, style.bold);

  let { kind, level } = style;
  const outline = child(properties, 'outlineLvl')?.attrs.val;
  if (outline !== undefined && kind !== 'skip') {
    if (Number(outline) < 9) { kind = 'heading'; level = Number(outline) + 1; }
    else if (kind === 'heading') { kind = 'text'; level = null; }
  }
  const numbering = path(properties, 'numPr', 'numId')?.attrs.val;
  return {
    kind,
    level,
    text: text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim(),
    list: kind === 'text' && numbering !== undefined && numbering !== '0',
    bold: letters > 0 && boldLetters === letters,
  };
}

function readBlocks(container, styles, report) {
  const blocks = [];
  container.children.forEach(node => {
    if (typeof node === 'string') return;
    if (node.name === 'p') {
      const block = readParagraph(node, styles, report);
      if (block.text && block.kind !== 'skip') blocks.push(block);
    } else if (node.name === 'tbl') {
      const rows = elements(node, 'tr').map(row => elements(row, 'tc').map(cell => readBlocks(cell, styles, report)));
      // Some forms put their headings inside a table; those keep their structure.
      if (rows.flat(2).some(block => block.kind === 'heading')) blocks.push(...rows.flat(2));
      else rows.forEach(cells => {
        const values = cells.map(cell => cell.map(block => block.text).join(' ').replace(/\n/g, ' '));
        const text = values.some(Boolean) ? values.join(' | ') : '';
        if (text) blocks.push({ kind: 'text', level: null, text, list: false, bold: false });
      });
    } else if (node.name === 'sdt') {
      const gallery = path(node, 'sdtPr', 'docPartObj', 'docPartGallery')?.attrs.val || '';
      const content = child(node, 'sdtContent');
      if (content && !/table of contents/i.test(gallery)) blocks.push(...readBlocks(content, styles, report));
    } else if (!IGNORED.has(node.name) && !['tblPr', 'tcPr', 'sectPr'].includes(node.name)) {
      blocks.push(...readBlocks(node, styles, report));
    }
  });
  return blocks;
}

const cleanTitle = text => text
  .replace(/\s+/g, ' ')
  .replace(/^(?:\d+[.)](?:\d+[.)]?)*|[A-Z][.)])\s+/, '')
  .trim();

function nameFromFile(fileName) {
  return String(fileName || '').replace(/\.(docx|dotx)$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function readDocxTemplate(bytes, fileName = '') {
  if (bytes.length > MAX_DOCX_BYTES) throw new Error('This Word file is over 10 MB. Remove large pictures and try again.');
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new Error('This is an older .doc file or a password-protected document. In Word, remove any password, save it as .docx and try again.');
  }

  let files;
  try {
    files = unzipSync(bytes, {
      filter: file => {
        if (file.name !== '_rels/.rels' && !/^word\/[^/]+\.xml$/.test(file.name)) return false;
        if (file.originalSize > MAX_XML_BYTES) throw new Error('too large');
        return true;
      },
    });
  } catch {
    throw new Error('This file could not be read as a Word document. Save it as .docx in Word and try again.');
  }

  const relationships = files['_rels/.rels'] ? elements(child(parseXml(strFromU8(files['_rels/.rels'])), 'Relationships'), 'Relationship') : [];
  const target = relationships.find(item => /\/officeDocument$/.test(item.attrs.Type || ''))?.attrs.Target;
  const documentFile = files[String(target || '').replace(/^\//, '')] || files['word/document.xml'];
  const body = documentFile && path(parseXml(strFromU8(documentFile)), 'document', 'body');
  if (!body) throw new Error('This file is not a Word document. Choose a .docx file.');

  const report = { pictures: 0 };
  const styles = readStyles(files['word/styles.xml'] && strFromU8(files['word/styles.xml']));
  const blocks = readBlocks(body, styles, report);
  let guessedHeadings = false;
  if (!blocks.some(block => block.kind === 'heading')) {
    blocks.forEach(block => {
      if (block.kind === 'text' && block.bold && !block.list && block.text.length <= 100 && !/[.:;,\n]$/.test(block.text) && !block.text.includes('\n')) {
        Object.assign(block, { kind: 'heading', level: 1 });
        guessedHeadings = true;
      }
    });
  }
  const headings = blocks.filter(block => block.kind === 'heading');
  if (!headings.length) throw new Error('No headings were found. In Word, give each section title the “Heading 1” style, save the file and try again.');

  let title = blocks.find(block => block.kind === 'title')?.text || '';
  const topLevel = Math.min(...headings.map(block => block.level));
  // One opening heading above all the others is the document's title, not a section.
  if (headings[0].level === topLevel && headings.length > 2 && headings.filter(block => block.level === topLevel).length === 1) {
    title = title || headings[0].text;
    headings[0].kind = 'title';
  }
  const mainLevel = Math.min(...headings.filter(block => block.kind === 'heading').map(block => block.level));

  return {
    name: (cleanTitle(title) || nameFromFile(fileName) || 'Imported report template').slice(0, 120),
    blocks,
    mainLevel,
    hasSubheadings: headings.some(block => block.kind === 'heading' && block.level > mainLevel),
    guessedHeadings,
    pictures: report.pictures,
  };
}

export function buildTemplateFromDocx(source, { includeSubheadings = false, textAs = 'starter_text' } = {}) {
  const sections = [];
  const introduction = [];
  let current = null;

  source.blocks.forEach(block => {
    if (block.kind === 'title' || block.kind === 'subtitle') return;
    if (block.kind === 'heading' && (includeSubheadings || block.level === source.mainLevel)) {
      const heading = cleanTitle(block.text);
      if (!heading) return;
      current = { title: heading, lines: [], notes: [] };
      sections.push(current);
      return;
    }
    const line = `${block.list ? '• ' : ''}${block.text}`;
    const guidance = block.text.match(/^\[([\s\S]+)\]$/);
    if (!current) introduction.push(line);
    else if (guidance) current.notes.push(guidance[1].trim());
    else current.lines.push({ text: line, list: block.list });
  });

  const warnings = [];
  if (source.guessedHeadings) warnings.push('This document does not use Word heading styles, so short bold lines were read as section titles. Check them carefully.');
  if (introduction.length) warnings.push('Text before the first section heading was left out.');
  if (source.pictures) warnings.push('Pictures, text boxes and drawings were left out.');
  if (sections.length > MAX_SECTIONS) warnings.push(`A template can hold ${MAX_SECTIONS} sections. The last ${sections.length - MAX_SECTIONS} of ${sections.length} were left out.`);

  let shortened = false;
  const fit = (text, limit) => {
    if (text.length > limit) shortened = true;
    return text.slice(0, limit);
  };
  const built = sections.slice(0, MAX_SECTIONS).map((section, index) => {
    const text = section.lines.map((line, position) => {
      const joined = line.list && section.lines[position - 1]?.list;
      return `${position === 0 ? '' : joined ? '\n' : '\n\n'}${line.text}`;
    }).join('');
    const asNotes = textAs === 'instructions';
    return {
      title: fit(section.title, MAX_TITLE),
      section_type: 'manual',
      source_type: null,
      instructions: fit([...section.notes, ...(asNotes && text ? [text] : [])].join('\n\n'), MAX_INSTRUCTIONS),
      starter_text: asNotes ? '' : fit(text, MAX_STARTER_TEXT),
      visualization: 'none',
      is_required: true,
      position: (index + 1) * 10,
    };
  });
  if (shortened) warnings.push('Some text was too long for a template and was shortened.');

  return { template: { id: null, name: source.name, description: '', is_builtin: false, sections: built }, warnings };
}
