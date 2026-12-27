import { strFromU8, unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { openData } from '..';
import type { Platform } from '../../platform';
import { createWebPlatform } from '../../platform/web';
import { loadDevice } from '../device';
import { mdBlock, parseMarkdown } from '../import/markdown';
import { newBlock, setPart } from '../notes/content';
import { encodeInk, groupLines, isInside, strokesIn, type Stroke } from '../notes/ink';
import { createPage, editPage, trashPage } from '../pages';
import { startStore } from '../startup';
import { toHtml, toPlainText, type DocLine, type NoteDoc } from './document';
import { safeFileName, toMarkdown } from './markdown';
import { startMirror } from './mirror';
import { exportAllNotes, exportNoteMarkdown, exportNotesToFolder, exportNoteWord, type Drawing } from './notes';
import { pageEnds, writePdf } from './pdf';

const draw: Drawing = {
  ink: async (strokes) => (strokes.length > 0 ? { bytes: new Uint8Array([strokes.length]), width: 10, height: 10, shown: 20 } : null),
  picture: async () => ({ width: 200, height: 100, extension: 'jpg', converted: null }),
};
const pen = (id: number, ...points: number[]): Stroke => ({ id: String(id), tool: 'PEN', color: 1, width: 2, points });

async function make() {
  const web = await createWebPlatform();
  const saved = new Map<string, Uint8Array>();
  const folder = new Map<string, string>();
  let writes = 0;
  const platform: Platform = {
    ...web,
    files: { ...web.files, exportFile: async (from, name) => !!saved.set(name, await web.files.read(from)) },
    folders: {
      pick: async () => null,
      list: async () => [],
      copyIn: async () => undefined,
      copyOut: async (from, _, path) => {
        writes++;
        folder.set(path, new TextDecoder().decode(await web.files.read(from)));
      },
      remove: async (_, path) => void folder.delete(path),
      release: async () => undefined,
    },
  };
  await openData(platform);
  const store = await startStore(platform);
  await platform.files.write('files/note_images/cat.jpg', new Uint8Array([1, 2, 3]));
  const book = await createPage(store, { parentId: null, title: 'Home: plans', icon: '🏠', coverColor: 1 });
  const add = (title: string) => createPage(store, { parentId: book, title }, (id) => [newBlock(id, 1, { text: `About ${title}` }), newBlock(id, 2, { type: 'IMAGE', text: 'cat.jpg' }), newBlock(id, 3, { type: 'IMAGE', text: 'gone.jpg' })]);
  const note = await add('Kitchen');
  await store.write([setPart(note, 'ink', encodeInk([pen(1, 1, 2, 1)]))]);
  return { platform, store, saved, folder, book, note, add, written: () => writes };
}

it('writes Markdown that reads back the same', () => {
  const blocks = [
    mdBlock('H1', 'Kitchen plan'),
    mdBlock('PARAGRAPH', 'First line\nsecond line of the same paragraph'),
    mdBlock('PARAGRAPH', '# not a heading'),
    mdBlock('PARAGRAPH', '- not a bullet'),
    mdBlock('PARAGRAPH', '1. not a number'),
    mdBlock('PARAGRAPH', '> not a quote'),
    mdBlock('H2', 'Materials'),
    mdBlock('BULLET', 'Tile'),
    mdBlock('BULLET', 'Grout', { indent: 1 }),
    mdBlock('BULLET', 'Sanded', { indent: 2 }),
    mdBlock('NUMBERED', 'Measure'),
    mdBlock('NUMBERED', 'Sub step', { indent: 1 }),
    mdBlock('NUMBERED', 'Order'),
    mdBlock('TODO', 'Call plumber', { checked: true }),
    mdBlock('TODO', 'Pick paint', { indent: 1 }),
    mdBlock('H3', 'Notes'),
    mdBlock('QUOTE', 'Measure twice\ncut once'),
    mdBlock('CALLOUT', 'Permit needed\nbefore March'),
    mdBlock('CODE', 'a = 1\n\nb = ```2```'),
    mdBlock('DIVIDER', ''),
    mdBlock('LINK', 'https://example.com/x'),
    mdBlock('IMAGE', 'attachments/photo one.jpg'),
    mdBlock('PARAGRAPH', 'Some **bold** and *italic* text'),
  ];
  const back = parseMarkdown(toMarkdown(blocks, { title: 'Kitchen', icon: '🏠', color: 'Rose' }));
  expect(back.blocks).toEqual(blocks);
  expect(back.frontMatter).toMatchObject({ color: 'Rose', icon: '🏠' });
  expect(['a/b', ' ..x. ', 'CON', '', 'a\nb'].map(safeFileName)).toEqual(['a-b', 'x', 'CON_', 'Untitled', 'a-b']);
});

it('writes one note as Markdown or Word, and leaves no work files', async () => {
  const { platform, store, saved, note } = await make();
  const page = store.get().pages.find((p) => p.id === note)!;
  await exportNoteMarkdown(store, platform, draw, page);
  await exportNoteWord(store, platform, draw, page);
  const md = unzipSync(saved.get('Kitchen.zip')!);
  expect(Object.keys(md)).toEqual(['Kitchen.md', 'attachments/cat.jpg', `attachments/Kitchen-handwriting-${note.slice(0, 6)}.png`]);
  expect(strFromU8(md['Kitchen.md']!)).toContain('About Kitchen\n\n![](attachments/cat.jpg)\n\n![Handwriting]');
  const docx = unzipSync(saved.get('Kitchen.docx')!);
  expect(Object.keys(docx)[0]).toBe('[Content_Types].xml');
  expect(docx['word/media/image1.jpg']).toEqual(new Uint8Array([1, 2, 3]));
  expect(docx['word/media/image2.png']).toEqual(new Uint8Array([1]));
  expect(strFromU8(docx['word/document.xml']!)).toContain('Home: plans');
  expect(await platform.files.list('cache/notes')).toEqual([]);
});

it('exports everything in folders like the notebooks', async () => {
  const { platform, store, saved, add, book } = await make();
  await add('kitchen');
  const styled = await createPage(store, { parentId: book, title: 'Styled' }, (id) => [
    newBlock(id, 1, { type: 'H1', text: 'Big' }), newBlock(id, 2, { type: 'TODO', text: 'Paint', checked: true }), newBlock(id, 3, { type: 'BULLET', text: 'Sub' }),
  ]);
  const sub = await createPage(store, { parentId: styled, title: 'Deeper' });
  expect(sub).toBeTruthy();
  // The notebook is no note, so Word leaves it out; Markdown writes a page for it.
  expect(await exportAllNotes(store, platform, draw, 'word', () => undefined)).toBe(4);
  expect(await exportAllNotes(store, platform, draw, 'markdown', () => undefined)).toBe(5);
  const word = unzipSync(saved.get('Onespace notes (Word).zip')!);
  expect(Object.keys(word)).toEqual(['Home- plans/Kitchen.docx', 'Home- plans/kitchen (2).docx', 'Home- plans/Styled/Deeper.docx', 'Home- plans/Styled.docx']);
  const doc = strFromU8(unzipSync(word['Home- plans/Styled.docx']!)['word/document.xml']!);
  expect(doc).toContain('<w:pStyle w:val="Heading1"/>');
  expect(doc).toContain('☑');
  const md = unzipSync(saved.get('Onespace notes (Markdown).zip')!);
  expect(Object.keys(md).filter((k) => k.endsWith('.md')).sort()).toEqual(['Home- plans.md', 'Home- plans/Kitchen.md', 'Home- plans/Styled.md', 'Home- plans/Styled/Deeper.md', 'Home- plans/kitchen (2).md']);
  expect(Object.keys(md)).toContain('Home- plans/attachments/cat.jpg');
  expect(strFromU8(md['Home- plans.md']!)).toContain('[Kitchen](Home-%20plans/Kitchen.md)');
  expect(strFromU8(md['Home- plans/Styled.md']!)).toContain('# Big\n\n- [x] Paint\n- Sub');
  // Cancelled: nothing counted.
  platform.files.exportFile = async () => false;
  expect(await exportAllNotes(store, platform, draw, 'markdown', () => undefined)).toBeNull();
});

it('exports the same Markdown tree into a folder, leaving what was there', async () => {
  const { platform, store, folder, note } = await make();
  folder.set('Onespace Export/mine.txt', 'kept');
  expect(await exportNotesToFolder(store, platform, draw, 'f', () => undefined)).toBe(2);
  expect([...folder.keys()].sort()).toEqual([
    'Onespace Export/Home- plans.md', 'Onespace Export/Home- plans/Kitchen.md', 'Onespace Export/Home- plans/attachments/Kitchen-handwriting-' + note.slice(0, 6) + '.png',
    'Onespace Export/Home- plans/attachments/cat.jpg', 'Onespace Export/mine.txt',
  ]);
  expect(folder.get('Onespace Export/Home- plans/Kitchen.md')).toContain('About Kitchen');
  expect(await platform.files.list('cache/notes')).toEqual([]);
});

it('escapes what pasted HTML and plain text need', () => {
  const line = (type: DocLine['type'], text: string, more: Partial<DocLine> = {}): DocLine => ({ kind: 'line', type, text, checked: false, indent: 0, number: 0, colored: false, ...more });
  const doc: NoteDoc = {
    title: 'Kitchen <remodel> & plan', icon: null, tint: 0xe0567a, about: '', extras: [], handwriting: null,
    parts: [line('BULLET', 'Tile\u0007'), line('NUMBERED', 'Order', { number: 2, indent: 1 }), line('TODO', 'Call', { checked: true }), { kind: 'link', url: 'https://example.com/a?b=1&c=2' }],
  };
  expect(toHtml(doc)).toContain('Kitchen &lt;remodel&gt; &amp; plan');
  expect(toHtml(doc)).toContain('&nbsp;Tile</p>');
  expect(toPlainText(doc)).toBe('Kitchen <remodel> & plan\n\n• Tile\u0007\n  2. Order\n☑ Call\nhttps://example.com/a?b=1&c=2');
});

it('keeps a folder of Markdown in step, writing only what changed', async () => {
  const { platform, store, folder, book, note, add, written } = await make();
  const device = await loadDevice(platform.files);
  const mirror = startMirror(store, platform, device, { draw, flush: async () => undefined });
  await mirror.setFolder({ id: '1', name: 'Vault' });
  expect(mirror.get()).toEqual({ running: false, problem: null });
  expect([...folder.keys()].filter((k) => k.endsWith('.md')).sort()).toEqual(['Onespace Notes/Home- plans.md', 'Onespace Notes/Home- plans/Kitchen.md']);
  await mirror.stop();

  folder.set('Onespace Notes/mine.md', 'Not from Onespace');
  const again = async () => {
    // A new start, as after opening the app.
    const next = startMirror(store, platform, device, { draw, flush: async () => undefined, wait: 0 });
    await new Promise((r) => setTimeout(r, 30));
    await next.stop();
  };
  const before = written();
  await again();
  expect(written()).toBe(before);
  await add('Bath');
  await again();
  // The notebook's file links to it, and it has a picture.
  expect(written()).toBe(before + 3);
  await editPage(store, book, { title: 'House' });
  await trashPage(store, note);
  await again();
  expect([...folder.keys()].sort()).toEqual(['Onespace Notes/House.md', 'Onespace Notes/House/Bath.md', 'Onespace Notes/House/attachments/cat.jpg', 'Onespace Notes/mine.md']);
});

it('cuts pages between lines, and writes a PDF with its offsets right', () => {
  const lines = Array.from({ length: 30 }, (_, i) => ({ top: i * 24, bottom: i * 24 + 24 }));
  expect(pageEnds(lines, 720, 250, 250)).toEqual([240, 480, 720]);
  // Something taller than a page is cut.
  expect(pageEnds([{ top: 0, bottom: 600 }], 600, 250, 250)).toEqual([250, 500, 600]);
  const pdf = writePdf('Plan é 🏠', [{ jpeg: new Uint8Array([1, 2]), width: 1, height: 1, text: [{ text: 'Tile “x”', x: 10, y: 20, width: 40, size: 10 }] }]);
  const text = new TextDecoder('latin1').decode(pdf);
  const table = Number(/startxref\n(\d+)/.exec(text)![1]);
  expect(text.slice(table, table + 4)).toBe('xref');
  [...text.matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, i) => expect(text.slice(Number(m[1]))).toMatch(new RegExp(`^${i + 1} 0 obj`)));
});

it('selects and reads handwriting as the Kotlin app does', () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]] as const;
  expect([isInside([5, 5], square), isInside([15, 5], square)]).toEqual([true, false]);
  expect(strokesIn([pen(1, 1, 1, 1, 2, 2, 1, 30, 30, 1), pen(2, 5, 5, 1, 30, 30, 1)], square).map((s) => s.id)).toEqual(['1']);
  const st = (id: number, x: number, top: number, bottom: number) => pen(id, x, top, 1, x + 5, bottom, 1);
  const strokes = [st(1, 50, 100, 130), st(2, 10, 102, 128), st(3, 30, 92, 95), st(4, 20, 160, 190), st(5, 5, 158, 191)];
  expect(groupLines(strokes).map((l) => l.map((s) => s.id))).toEqual([['2', '3', '1'], ['5', '4']]);
  expect(groupLines([...strokes, { ...strokes[0]!, id: '9', tool: 'HIGHLIGHTER' }])).toHaveLength(2);
});
