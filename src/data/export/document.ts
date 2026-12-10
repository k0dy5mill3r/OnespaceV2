import type { ArchiveSource, StoragePath } from '../../platform';
import type { BlockType } from '../model';

/** A note laid out for sharing with its styling, as in the Kotlin app: a Word document, or HTML for pasting elsewhere. */

export interface DocPicture {
  file: StoragePath;
  extension: 'png' | 'jpg';
  /** The picture's own size. */
  width: number;
  height: number;
  /** How wide it's shown, where a note is about 380 wide. */
  shown: number;
}
export interface DocLine {
  kind: 'line';
  type: BlockType;
  text: string;
  checked: boolean;
  indent: number;
  number: number;
  /** Its marks are in the note's color. */
  colored: boolean;
}
export type DocPart = DocLine | { kind: 'link'; url: string } | { kind: 'picture'; picture: DocPicture };

export interface NoteDoc {
  title: string;
  icon: string | null;
  /** 0xRRGGBB */
  tint: number;
  /** Where the note is, and when it changed. */
  about: string;
  parts: DocPart[];
  /** Free text boxes and pictures, after the typed text. */
  extras: DocPart[];
  handwriting: DocPicture | null;
}

export const ACCENTS = [0x6c5ce7, 0xe0567a, 0xf08c2e, 0x2ba86a, 0x1e88e5, 0x00a3a3, 0x8e6e53, 0x5e6472];
export const INK = 0x1c1b1f;
export const MUTED = 0x6b6773;
export const CODE_BACK = 0x1e1c27;
export const CODE_TEXT = 0xe9e6f2;
const LINK = 0x1e66d0;

const hex = (color: number) => color.toString(16).padStart(6, '0').toUpperCase();
export const css = (color: number): string => `#${hex(color)}`;
/** A color laid over white, since Word has no see-through fills. */
export const pale = (color: number, alpha: number): number =>
  [16, 8, 0].reduce((out, shift) => out | (Math.floor(((color >> shift) & 255) * alpha + 255 * (1 - alpha)) << shift), 0);

/** Leaves out characters XML can't hold, like stray control codes from pasted text. */
const xml = (text: string) =>
  text
    .replace(/[^\P{Cc}\t\n\r]|[\p{Cs}￾￿]/gu, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const heading = (doc: NoteDoc) => [doc.icon, doc.title.trim() || 'Untitled'].filter(Boolean).join(' ');

// ---------- Word

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
/** 6.3 inches of text hold a phone-wide note. */
const EMU = (6.3 * 914400) / 380;

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  underline?: boolean;
  color?: number | undefined;
  size?: number;
  font?: string;
}
const run = (text: string, { bold, italic, strike, underline, color, size, font }: RunStyle = {}) => {
  if (!text) return '';
  // Word wants these in this order.
  const style = [
    font && `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>`,
    bold && '<w:b/>',
    italic && '<w:i/>',
    strike && '<w:strike/>',
    color !== undefined && `<w:color w:val="${hex(color)}"/>`,
    size && `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
    underline && '<w:u w:val="single"/>',
  ].filter(Boolean).join('');
  const lines = text.split('\n').map((l) => `<w:t xml:space="preserve">${xml(l)}</w:t>`);
  return `<w:r>${style && `<w:rPr>${style}</w:rPr>`}${lines.join('<w:br/>')}</w:r>`;
};
/** `settings` in Word's order: borders, shading, spacing, indent, alignment. */
const paragraph = (content: string, settings = '', style = '') => `<w:p><w:pPr>${style && `<w:pStyle w:val="${style}"/>`}${settings}</w:pPr>${content}</w:p>`;
const border = (side: string, size: number, space: number, color: number) => `<w:${side} w:val="single" w:sz="${size}" w:space="${space}" w:color="${hex(color)}"/>`;
const borders = (...sides: string[]) => `<w:pBdr>${sides.join('')}</w:pBdr>`;
const spacing = (before: number, after: number) => `<w:spacing w:before="${before}" w:after="${after}"/>`;
const indented = (left: number, more = '') => `<w:ind w:left="${left}"${more}/>`;

/** A filled box with a bar on its left. */
const box = (fill: number, bar: number, barSize: number, left: number) =>
  borders(border('top', 4, 6, fill), border('left', barSize, barSize > 4 ? 8 : 6, bar), border('bottom', 4, 6, fill), border('right', 4, 6, fill)) +
  `<w:shd w:val="clear" w:color="auto" w:fill="${hex(fill)}"/>${spacing(160, 160)}${indented(left, ' w:right="120"')}`;

/** What goes into the .docx, which is a zip. */
export function toDocx(doc: NoteDoc): ArchiveSource[] {
  const { tint } = doc;
  const pictures: DocPicture[] = [];
  const links: string[] = [];

  const picture = (p: DocPicture) => {
    const id = pictures.push(p);
    const cx = Math.round(Math.min(380, Math.max(24, p.shown)) * EMU);
    const cy = Math.round((cx * p.height) / Math.max(1, p.width));
    return paragraph(
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/>` +
        '<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>' +
        `<a:graphic><a:graphicData uri="${DRAWING}/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}"/><pic:cNvPicPr/></pic:nvPicPr>` +
        `<pic:blipFill><a:blip r:embed="image${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
        `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
        '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>',
      spacing(120, 120),
    );
  };

  const part = (p: DocPart): string => {
    if (p.kind === 'picture') return picture(p.picture);
    if (p.kind === 'link') return paragraph(`<w:hyperlink r:id="link${links.push(p.url)}">${run(p.url, { color: LINK, underline: true })}</w:hyperlink>`);
    const { text, checked, colored } = p;
    const mark = colored ? tint : INK;
    const left = p.indent * 360;
    const hanging = (by: number, of = by) => indented(left + by, ` w:hanging="${of}"`);
    switch (p.type) {
      case 'H1':
        return paragraph(run(text), borders(border('left', 36, 8, colored ? tint : pale(tint, 0.45))), 'Heading1');
      case 'H2':
        return paragraph(run(text), '', 'Heading2');
      case 'H3':
        return paragraph(run(text, { color: colored ? tint : undefined }), '', 'Heading3');
      case 'BULLET':
        return paragraph(run(p.indent % 2 === 0 ? '●' : '○', { color: mark, size: 14 }) + run(`  ${text}`), hanging(360, 280));
      case 'NUMBERED':
        return paragraph(run(`${p.number}.`, { bold: true, color: mark }) + run(`  ${text}`), hanging(400));
      case 'TODO':
        return paragraph(run(checked ? '☑' : '☐', { color: checked ? mark : MUTED, size: 26 }) + run('  ') + run(text, checked ? { strike: true, color: MUTED } : {}), hanging(400));
      case 'QUOTE':
        return paragraph(run(text, { italic: true, size: 26, font: 'Georgia' }), borders(border('left', 24, 10, pale(mark, 0.6))) + spacing(120, 120) + indented(left + 240));
      case 'CALLOUT':
        return paragraph(run(`💡  ${text}`), box(pale(tint, 0.13), tint, 36, left + 200));
      case 'CODE':
        return paragraph(run(text, { color: CODE_TEXT, font: 'Consolas', size: 19 }), box(CODE_BACK, CODE_BACK, 4, left + 120));
      case 'DIVIDER':
        return paragraph(run('●   ●   ●', { color: pale(mark, 0.7), size: 14 }), `${spacing(200, 200)}<w:jc w:val="center"/>`);
      case 'PAGE':
        return paragraph(run('↳ ', { color: mark }) + run(text, { bold: true }));
      default:
        return paragraph(run(text), left > 0 ? indented(left) : '');
    }
  };

  const body = [
    paragraph(run(heading(doc)), borders(border('bottom', 18, 6, tint)), 'Title'),
    doc.about && paragraph(run(doc.about, { color: MUTED, size: 18 }), '<w:spacing w:after="240"/>'),
    ...doc.parts.map(part),
    doc.extras.length > 0 && paragraph('', `${borders(border('bottom', 4, 4, 0xdddae2))}<w:spacing w:before="240"/>`),
    ...doc.extras.map(part),
    doc.handwriting && paragraph(run('Handwriting', { bold: true, color: MUTED, size: 18 }), '<w:spacing w:before="320"/>') + picture(doc.handwriting),
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>',
  ].filter(Boolean).join('');

  const headingStyle = (level: number, size: number, before: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/>${spacing(before, 80)}<w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="${hex(INK)}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
  const styles =
    `${XML}<w:styles xmlns:w="${WORD}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/>` +
    `<w:color w:val="${hex(INK)}"/><w:sz w:val="23"/><w:szCs w:val="23"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>` +
    '<w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>' +
    `${headingStyle(1, 36, 360)}${headingStyle(2, 30, 280)}${headingStyle(3, 26, 220)}</w:styles>`;
  const relation = (id: string, type: string, target: string, more = '') => `<Relationship Id="${id}" Type="${type}" Target="${target}"${more}/>`;
  const relations = (...all: string[]) => `${XML}<Relationships xmlns="${PACKAGE}/relationships">${all.join('')}</Relationships>`;
  const nameOf = (p: DocPicture, i: number) => `media/image${i + 1}.${p.extension}`;

  return [
    {
      path: '[Content_Types].xml',
      text:
        `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    },
    { path: '_rels/.rels', text: relations(relation('doc', `${OFFICE}/officeDocument`, 'word/document.xml'), relation('core', `${PACKAGE}/relationships/metadata/core-properties`, 'docProps/core.xml')) },
    {
      path: 'docProps/core.xml',
      text: `${XML}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(doc.title.trim() || 'Untitled')}</dc:title><dc:creator>Onespace</dc:creator></cp:coreProperties>`,
    },
    {
      path: 'word/document.xml',
      text: `${XML}<w:document xmlns:w="${WORD}" xmlns:r="${OFFICE}" xmlns:wp="${DRAWING}/wordprocessingDrawing" xmlns:a="${DRAWING}/main" xmlns:pic="${DRAWING}/picture"><w:body>${body}</w:body></w:document>`,
    },
    { path: 'word/styles.xml', text: styles },
    {
      path: 'word/_rels/document.xml.rels',
      text: relations(
        relation('styles', `${OFFICE}/styles`, 'styles.xml'),
        ...pictures.map((p, i) => relation(`image${i + 1}`, `${OFFICE}/image`, nameOf(p, i))),
        ...links.map((url, i) => relation(`link${i + 1}`, `${OFFICE}/hyperlink`, xml(url), ' TargetMode="External"')),
      ),
    },
    ...pictures.map((p, i) => ({ path: `word/${nameOf(p, i)}`, file: p.file })),
  ];
}

// ---------- For the clipboard

/** Styled HTML, which mail, office and note apps read when pasting. Pictures stay out: a paste can't reach them. */
export function toHtml(doc: NoteDoc): string {
  const { tint } = doc;
  const escape = (text: string) => xml(text).replaceAll('\n', '<br>');
  const part = (p: DocPart): string => {
    if (p.kind === 'picture') return '';
    if (p.kind === 'link') return `<p><a href="${xml(p.url)}" style="color:${css(LINK)}">${escape(p.url)}</a></p>`;
    const text = escape(p.text);
    const mark = p.colored ? tint : INK;
    const row = (marker: string, content = text) => `<p style="margin:2px 0;margin-left:${p.indent * 24}px">${marker}${content}</p>`;
    switch (p.type) {
      case 'H1':
        return `<h2 style="font-size:24px;margin:20px 0 6px;padding-left:10px;border-left:5px solid ${css(p.colored ? tint : pale(tint, 0.45))}">${text}</h2>`;
      case 'H2':
        return `<h3 style="font-size:20px;margin:16px 0 4px">${text}</h3>`;
      case 'H3':
        return `<h4 style="font-size:17px;margin:12px 0 4px${p.colored ? `;color:${css(tint)}` : ''}">${text}</h4>`;
      case 'BULLET':
        return row(`<span style="color:${css(mark)}">${p.indent % 2 === 0 ? '●' : '○'}</span>&nbsp;&nbsp;`);
      case 'NUMBERED':
        return row(`<b style="color:${css(mark)}">${p.number}.</b>&nbsp;&nbsp;`);
      case 'TODO':
        return row(`<span style="color:${css(p.checked ? mark : MUTED)}">${p.checked ? '☑' : '☐'}</span>&nbsp;&nbsp;`, p.checked ? `<s style="color:${css(MUTED)}">${text}</s>` : text);
      case 'QUOTE':
        return `<blockquote style="margin:8px 0;padding-left:12px;border-left:4px solid ${css(pale(mark, 0.6))};font-family:Georgia,serif;font-style:italic;font-size:17px">${text}</blockquote>`;
      case 'CALLOUT':
        return `<div style="margin:8px 0;padding:10px 12px;border-radius:12px;border-left:4px solid ${css(tint)};background:${css(pale(tint, 0.13))}">💡&nbsp;&nbsp;${text}</div>`;
      case 'CODE':
        return `<pre style="margin:8px 0;padding:12px;border-radius:10px;background:${css(CODE_BACK)};color:${css(CODE_TEXT)};font-family:Consolas,monospace;font-size:13px;white-space:pre-wrap">${xml(p.text)}</pre>`;
      case 'DIVIDER':
        return `<p style="text-align:center;color:${css(pale(mark, 0.7))};letter-spacing:8px">●●●</p>`;
      case 'PAGE':
        return row(`<span style="color:${css(mark)}">↳</span> `, `<b>${text}</b>`);
      default:
        return row('');
    }
  };
  const extras = doc.extras.map(part).join('');
  return (
    `<div style="font-family:Roboto,Calibri,Arial,sans-serif;color:${css(INK)};font-size:15px;line-height:1.5">` +
    `<h1 style="font-size:28px;margin:0 0 4px;padding-bottom:6px;border-bottom:3px solid ${css(tint)}">${escape(heading(doc))}</h1>` +
    (doc.about && `<p style="color:${css(MUTED)};font-size:12px;margin:0 0 16px">${escape(doc.about)}</p>`) +
    doc.parts.map(part).join('') +
    (extras && `<hr style="border:none;border-top:1px solid #DDDAE2;margin:16px 0">${extras}`) +
    '</div>'
  );
}

export const toPlainText = (doc: NoteDoc): string =>
  [
    doc.title.trim() || 'Untitled',
    '',
    ...[...doc.parts, ...doc.extras].flatMap((p) => {
      if (p.kind === 'picture') return [];
      if (p.kind === 'link') return [p.url];
      const marks: Partial<Record<BlockType, string>> = { BULLET: '• ', NUMBERED: `${p.number}. `, TODO: p.checked ? '☑ ' : '☐ ', DIVIDER: '—' };
      return ['  '.repeat(p.indent) + (marks[p.type] ?? '') + p.text];
    }),
  ].join('\n').trimEnd();
