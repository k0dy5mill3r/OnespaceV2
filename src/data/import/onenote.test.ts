import { describe, expect, it } from 'vitest';
import { openData } from '..';
import { createWebPlatform } from '../../platform/web';
import { readBlocks } from '../notes/content';
import { startStore } from '../startup';
import { pageTree } from '../pages';
import { IMPORT_DIR, importLabel, importNotes, readSources } from './notes';
import { decodeHtml, openMht, parseMht, savedPages } from './onenote';

const title = (text: string) => `<div style='direction:ltr;margin-top:0in;margin-left:0in;width:2.3in'>
<p style='margin:0in;font-family:"Calibri Light";font-size:20.0pt'>${text}</p>
</div>
<div style='direction:ltr;width:1.5in'>
<p style='margin:0in;font-family:Calibri;font-size:10.0pt;color:#767676'>Thursday, March 5, 2020</p>
<p style='margin:0in;font-family:Calibri;font-size:10.0pt;color:#767676'>10:24 AM</p>
</div>`;
const page = (body: string) => `<html xmlns:o="urn:schemas-microsoft-com:office:office">
<head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=ProgId content=OneNote.File><meta name=Generator content="Microsoft OneNote 15"></head>
<body lang=en-US style='font-family:Calibri;font-size:11.0pt'><div style='direction:ltr;border-width:100%'>${body}</div></body></html>`;
const SECTION = page(`${title('Café plans')}
<p style='margin:0in'>First line</p>
<p style='margin:0in'><img width=16 height=16 src="Trip_files/tag.png" alt="To Do">Buy
tickets</p>
<ul style='direction:ltr'><li style='vertical-align:middle'><span>Milk</span></li><ul><li>Oat</li></ul></ul>
<p style='margin:0in'><img src="Trip_files/image001.png" width=300 height=200 alt="Machine generated text"></p>
<p style='margin:0in'>https://example.com/a</p>
<p style='margin:0in;font-size:20.0pt'>Big, not a title</p>
${title('&nbsp;')}<p>Second page</p>`);

const quoted = (text: string) =>
  [...new TextEncoder().encode(text)].map((b) => (b === 61 || b > 126 ? `=${b.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(b))).join('').replace(/([^\n]{60}[^=\n]{3})(?=[^\n])/g, '$1=\n').replace(/\n/g, '\r\n');
const mht = (html: string) => new TextEncoder().encode(`MIME-Version: 1.0
Content-Type: multipart/related;
\tboundary="----=_NextPart_01"

This document is a Single File Web Page.

------=_NextPart_01
Content-Location: file:///C:/ABC/Trip.htm
Content-Transfer-Encoding: quoted-printable
Content-Type: text/html; charset="utf-8"

@@
------=_NextPart_01
Content-Location: file:///C:/ABC/Trip_files/image001.png
Content-Transfer-Encoding: base64
Content-Type: image/png

AQID
BAU=

------=_NextPart_01--
`.replace(/\n/g, '\r\n').replace('@@', () => quoted(html)));

const EXPECTED = ['PARAGRAPH:0:First line', 'TODO:0:Buy tickets', 'BULLET:0:Milk', 'BULLET:1:Oat', 'IMAGE:0:Trip_files/image001.png', 'LINK:0:https://example.com/a', 'PARAGRAPH:0:Big, not a title'];

describe('OneNote exports', () => {
  it('splits a section into pages, with tags, lists and pictures in place', () => {
    const pages = savedPages(SECTION, 'Trip');
    expect(pages.map((p) => p.title)).toEqual(['Café plans', 'Untitled']);
    expect(pages[0]!.blocks.map((b) => `${b.type}:${b.indent}:${b.text}`)).toEqual(EXPECTED);
    expect(pages[1]!.blocks.map((b) => b.text)).toEqual(['Second page']);
    expect(savedPages(page('<p>No title</p>'), 'Trip').map((p) => p.title)).toEqual(['Trip']);
  });

  it('reads single-file pages and their encodings', () => {
    const parts = parseMht(mht(SECTION));
    expect(parts.map((p) => p.type)).toEqual(['text/html', 'image/png']);
    expect(decodeHtml(parts[0]!.bytes(), parts[0]!.charset).replace(/\r/g, '')).toBe(SECTION);
    expect([...parts[1]!.bytes()]).toEqual([1, 2, 3, 4, 5]);
    expect(decodeHtml(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), 'windows-1252')).toBe('café');
    expect(decodeHtml(new Uint8Array([0xff, 0xfe, 0x68, 0, 0xe9, 0]), 'unicode')).toBe('hé');
    expect(parseMht(new TextEncoder().encode('not mail'))).toEqual([]);
  });

  it('imports .mht and .html with their pictures, keeping folders', async () => {
    const platform = await createWebPlatform();
    await openData(platform);
    const store = await startStore(platform);
    const html = new TextEncoder().encode(SECTION.replace('Café plans', 'Other'));
    await platform.files.write(`${IMPORT_DIR}/OneNote/Trip.mht`, mht(SECTION));
    await platform.files.write(`${IMPORT_DIR}/OneNote/Broken.mht`, new Uint8Array([1, 2]));
    await platform.files.write(`${IMPORT_DIR}/OneNote/Work/Plans.htm`, html);
    await platform.files.write(`${IMPORT_DIR}/OneNote/Work/Trip_files/image001.png`, new Uint8Array([9]));
    const names = ['OneNote/Trip.mht', 'OneNote/Broken.mht', 'OneNote/Work/Plans.htm', 'OneNote/Work/Trip_files/image001.png'];
    const seen: number[] = [];
    const result = await importNotes(store, platform, await readSources(platform, names), importLabel(['OneNote.zip']), async (bytes) => {
      seen.push(bytes.length);
      return { bytes, extension: 'png', aspect: 1 };
    });
    expect(result).toMatchObject({ notes: 4, pictures: 2, skipped: 1 });
    expect(seen.sort()).toEqual([1, 5]);
    const tree = pageTree(store.get().pages);
    const book = tree.byId.get(result.notebookId!)!;
    expect(book.title).toBe('OneNote import');
    const names2 = (id: string): unknown[] => tree.children(id).map((p) => (p.isFolder ? [p.title, names2(p.id)] : p.title));
    expect(names2(book.id)).toEqual([['Trip', ['Café plans', 'Untitled']], ['Work', [['Plans', ['Other', 'Untitled']]]]]);
    const cafe = [...tree.byId.values()].find((p) => p.title === 'Café plans')!;
    const blocks = await readBlocks(platform.db, cafe.id);
    expect(blocks.map((b) => b.type)).toEqual(EXPECTED.map((e) => e.split(':')[0]));
    expect(await platform.files.list('files/note_images')).toContain(blocks.find((b) => b.type === 'IMAGE')!.text);
  });
});

describe('odd OneNote exports', () => {
  const lines = (body: string) => savedPages(page(body), 'x')[0]!.blocks.map((b) => `${b.type}:${b.text}`);

  it('keeps a table’s rows together, whose cells hold paragraphs', () => {
    const cell = (html: string) => `<td style='border:solid #A3A3A3 1.0pt;width:.9in'>\n  <p style='margin:0in'>${html}</p>\n  </td>`;
    expect(lines(`<p>Before</p><table><tr>${cell('Item')}${cell('Cost')}</tr>\n<tr>${cell('Tile')}${cell('<b>$400</b>')}</tr></table><p>After</p>`)).toEqual(['PARAGRAPH:Before', 'PARAGRAPH:Item | Cost |\nTile | **$400** |', 'PARAGRAPH:After']);
    expect(lines(`<table><tr>${cell('Photo')}${cell('<img src="a.png" width=300 height=200>')}</tr></table>`)).toEqual(['PARAGRAPH:Photo | |', 'IMAGE:a.png']);
    // As the Kotlin app writes rows whose cells hold plain text.
    expect(lines('<table><tr><td>Tile</td><td>$400</td></tr></table>')).toEqual(['PARAGRAPH:Tile | $400 |']);
  });

  it('keeps pictures out of the text, wherever they stand', () => {
    expect(lines('<p>Look: <b><img src="a.png"></b> there</p>')).toEqual(['PARAGRAPH:Look:', 'IMAGE:a.png', 'PARAGRAPH:there']);
    expect(lines('<ul><li>One<img src="a.png"></li></ul><pre>x <img src="b.png"> y</pre>')).toEqual(['BULLET:One', 'IMAGE:a.png', 'CODE:x', 'IMAGE:b.png', 'CODE:y']);
    expect(lines('<p><img alt="no source"></p><p><img src="" width=200></p><!-- <img src="c.png"> --><p>Text</p>')).toEqual(['PARAGRAPH:Text']);
    expect(lines(`<p><img src='d.png' data-fullres-src="big.png?a=1&amp;b=2"></p>`)).toEqual(['IMAGE:big.png?a=1&b=2']);
  });

  it('reads to-do tags in every state', () => {
    const tag = (alt: string) => `<p><img width=16 height=16 src="t.png" alt="${alt}">${alt}</p>`;
    const todo = savedPages(page(['To Do', 'To Do (Completed)', 'To-do, not completed', 'Important'].map(tag).join('')), 'x')[0]!.blocks;
    expect(todo.map((b) => [b.type, b.checked])).toEqual([['TODO', false], ['TODO', true], ['TODO', false], ['PARAGRAPH', false]]);
    // As the Kotlin app's "oneNoteToDosHaveNoStrayLines".
    const graph = savedPages(page('<p>https://1drv.ms/f/s!Abc123</p>\r\n<p>To-Do</p>\r\n<p data-tag="to-do:completed">\r\n  <span>Access the setup</span>\r\n</p>\r\n<p data-tag="to-do">\r\n<span>Create a</span>\r\n\r\n<span>diagram</span><br />second line</p>'), 'x')[0]!.blocks;
    expect(graph.map((b) => [b.type, b.text, b.checked])).toEqual([
      ['LINK', 'https://1drv.ms/f/s!Abc123', false], ['PARAGRAPH', 'To-Do', false], ['TODO', 'Access the setup', true], ['TODO', 'Create a diagram\nsecond line', false],
    ]);
  });

  it('is not confused by words JavaScript knows', () => {
    expect(lines('<p>a <constructor> b &constructor; c</p>')).toEqual(['PARAGRAPH:a b &constructor; c']);
  });

  it('opens files with plain line ends, nested parts, ids for pictures, and a cut-off end', () => {
    const file = `Content-Type: multipart/mixed; boundary=outer\n\n--outer\nContent-Type: multipart/related; boundary="in ner"\n\n--in ner\nContent-Type: text/html; charset=windows-1252\nContent-Transfer-Encoding: Quoted-Printable\n\n<p>caf=E9 =\nau lait<img src=3D"cid:pic@1"></p>\n--in ner\nContent-Type: image/png\nContent-ID: <pic@1>\nContent-Transfer-Encoding: BASE64\n\nAQIDBAUGB`;
    const inside = openMht(new TextEncoder().encode(file))!;
    expect(savedPages(inside.html, 'x')[0]!.blocks.map((b) => b.text)).toEqual(['café au lait', 'cid:pic@1']);
    expect([...inside.find('cid:pic@1')!.bytes()]).toEqual([1, 2, 3, 4, 5, 6]);
    expect(inside.find('cid:other')).toBeNull();
    expect(openMht(new TextEncoder().encode('Content-Type: image/png\n\nx'))).toBeNull();
  });

  it('finds pictures by folder before name, with spaces and either slash', () => {
    const part = (at: string, body: string) => `--b\nContent-Type: image/png\nContent-Location: ${at}\nContent-Transfer-Encoding: base64\n\n${body}\n`;
    const inside = openMht(new TextEncoder().encode(`Content-Type: multipart/related; boundary=b\n\n--b\nContent-Type: text/html\n\n<p>x</p>\n${part('file:///C:/A/One_files/image001.png', 'AQ==')}${part('file:///C:/A/Two%20b_files/image001.png', 'Ag==')}--b--`))!;
    expect(['One_files/image001.png', 'Two b_files/image001.png', 'Two%20b_files\\IMAGE001.png', 'elsewhere/image001.png'].map((l) => inside.find(l)!.bytes()[0])).toEqual([1, 2, 2, 1]);
  });

  it('imports web pages in the encoding they are in, and skips pictures it cannot find', async () => {
    const platform = await createWebPlatform();
    await openData(platform);
    const store = await startStore(platform);
    const latin = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
    await platform.files.write(`${IMPORT_DIR}/Menu.html`, latin('<html><head><meta charset="windows-1252"></head><body><p>Crème brûlée</p></body></html>'));
    await platform.files.write(`${IMPORT_DIR}/Empty.html`, latin(page(title('Nothing here'))));
    await platform.files.write(`${IMPORT_DIR}/Lost.htm`, latin(page(`${title('Lost')}<p>Text</p><p><img src="Lost_files/100%.png"></p><p><img src="data:image/png;base64,AQI="></p>`)));
    const result = await importNotes(store, platform, await readSources(platform, ['Menu.html', 'Empty.html', 'Lost.htm']), 'x', async (bytes) => ({ bytes, extension: 'png', aspect: 1 }));
    expect(result).toMatchObject({ notes: 3, pictures: 1, skipped: 0 });
    const found: Record<string, string[]> = {};
    for (const p of store.get().pages.filter((x) => x.parentId === result.notebookId)) found[p.title] = (await readBlocks(platform.db, p.id)).map((b) => (b.type === 'IMAGE' ? 'picture' : b.text));
    expect(found).toEqual({ Menu: ['Crème brûlée'], 'Nothing here': [''], Lost: ['Text', 'picture'] });
  });
});
