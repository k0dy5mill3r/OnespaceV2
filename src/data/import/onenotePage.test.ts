import { describe, expect, it } from 'vitest';
import { openData } from '..';
import { createWebPlatform } from '../../platform/web';
import { readBlocks } from '../notes/content';
import { decodeInk, encodeInk } from '../notes/ink';
import { decodeItems } from '../notes/items';
import { pageTree } from '../pages';
import { startStore } from '../startup';
import { GraphError, importOneNote, oneNoteSummary, type OneNoteClient } from './onenoteAccount';
import { compacted, convertOneNoteHtml, decodeTrace, graphError, pageParts, parseInkMl, placeOnPage, splitMultipart } from './onenotePage';

// The Kotlin app's LogicTest, "1.8: OneNote import".

describe('a OneNote page from Microsoft Graph', () => {
  it('reads its blocks and pictures', () => {
    const html = `<html lang="en-US"><head><title>Kitchen plan</title><meta name="created" content="2026-11-01T10:00:00.0000000" /></head>
      <body data-absolute-enabled="true" style="font-family:Calibri;font-size:11pt">
      <div style="position:absolute;left:48px;top:115px;width:624px">
        <h1>Kitchen plan</h1>
        <p data-tag="to-do">Order tile</p>
        <p data-tag="to-do:completed">Measure walls</p>
        <ul><li>Sink</li><li data-tag="to-do">Faucet</li></ul>
        <table><tr><td>Item</td><td>Cost</td></tr><tr><td>Tile</td><td>$400</td></tr></table>
      </div>
      <img style="position:absolute;left:100px;top:400px" width="320" height="240" src="https://graph.microsoft.com/v1.0/me/onenote/resources/abc/$value" data-fullres-src="https://graph.microsoft.com/v1.0/me/onenote/resources/abc-full/$value" />
      <div style="position:absolute;left:60px;top:700px"><img width="100" height="50" src="https://x/resources/def/$value?a=1&amp;b=2" /></div>
      </body></html>`;
    const c = convertOneNoteHtml(html);
    expect(c.blocks.some((b) => b.text === 'Kitchen plan' && b.type === 'PARAGRAPH')).toBe(false); // <title> isn't content
    expect(c.blocks).toContainEqual(expect.objectContaining({ type: 'TODO', text: 'Order tile', checked: false }));
    expect(c.blocks).toContainEqual(expect.objectContaining({ type: 'TODO', text: 'Measure walls', checked: true }));
    expect(c.blocks).toContainEqual(expect.objectContaining({ type: 'TODO', text: 'Faucet' }));
    expect(c.blocks).toContainEqual(expect.objectContaining({ type: 'BULLET', text: 'Sink' }));
    expect(c.blocks.some((b) => b.text.includes('Tile') && b.text.includes('400'))).toBe(true);
    expect(c.images).toHaveLength(2);
    expect(c.images[0]).toMatchObject({ url: 'https://graph.microsoft.com/v1.0/me/onenote/resources/abc-full/$value', x: 100, y: 400, width: 320 });
    // A picture inside a placed container takes the container's spot; entities are decoded.
    expect(c.images[1]!.y).toBe(700);
    expect(c.images[1]!.url.endsWith('?a=1&b=2')).toBe(true);
  });

  it('puts pictures where they flow in their box', () => {
    const c = convertOneNoteHtml(`<html><body>
      <div style="position:absolute;left:48px;top:120px;width:624px">
        <p>Before</p><img width="200" height="100" src="https://x/a" /><p>Between</p>
        <div><img style="width:300px;height:150px" src="https://x/b" /></div>
      </div>
      <div style="position:absolute;left:900px;top:80px"><img src="https://x/c" /></div>
      </body></html>`);
    expect(c.images).toHaveLength(3);
    // Both pictures flow in the first box: each sits below the text and picture above it, as in OneNote.
    expect(c.images[0]!.flow).toBe(c.images[1]!.flow);
    expect(c.images[0]!.y).toBeCloseTo(120 + 17.9, 0);
    expect(c.images[1]!.y).toBeCloseTo(120 + 17.9 + 102 + 17.9, 0);
    expect(c.images[1]).toMatchObject({ width: 300, height: 150 });
    // The far-right box is its own flow, kept at its place to the right.
    expect(c.images[2]!.flow).not.toBe(c.images[0]!.flow);
    expect(c.images[2]!.x).toBe(900);
  });

  it('has no stray lines around to-dos', () => {
    const blocks = convertOneNoteHtml(
      '<html><body><div style="position:absolute;left:48px;top:115px;width:624px">\r\n<p>https://1drv.ms/f/s!Abc123</p>\r\n<p>To-Do</p>\r\n' +
        '<p data-tag="to-do:completed" style="margin-top:0pt">\r\n  <span lang="en-US">Access the current setup</span>\r\n</p>\r\n' +
        '<p data-tag="to-do">\r\n<span>Create a</span>\r\n\r\n<span>diagram</span><br />second line</p>\r\n</div></body></html>',
    ).blocks;
    expect(blocks[0]!.type).toBe('LINK');
    expect(blocks[1]!.text).toBe('To-Do');
    expect(blocks[2]).toMatchObject({ type: 'TODO', text: 'Access the current setup', checked: true });
    expect(blocks[3]).toMatchObject({ text: 'Create a diagram\nsecond line', checked: false });
  });
});

describe('OneNote handwriting', () => {
  it('compacts imported ink', () => {
    // 1000 points 0.1 px apart along a line, plus one far point at the end.
    const points: number[] = [];
    for (let i = 0; i < 1000; i++) points.push(10 + i * 0.1, 20.123456, 0.5);
    points.push(300, 40, 0.987654);
    const s = { id: '1', tool: 'PEN' as const, color: 0xff000000, width: 2, points };
    const c = compacted(s, 5, 5);
    const count = c.points.length / 3;
    expect(count).toBeGreaterThanOrEqual(150);
    expect(count).toBeLessThanOrEqual(200);
    expect(c.points[0]).toBeCloseTo(15, 3);
    expect(c.points[1]).toBeCloseTo(25.1, 3);
    expect(c.points.at(-3)).toBeCloseTo(305, 3);
    expect(c.points.at(-1)).toBeCloseTo(0.99, 3);
    // Stored much smaller than the original.
    expect(encodeInk([c]).length * 4).toBeLessThan(encodeInk([s]).length);
  });

  it('reads InkML', () => {
    const strokes = parseInkMl(`<inkml:ink xmlns:inkml="http://www.w3.org/2003/InkML"><inkml:definitions>
      <inkml:context xml:id="ctx0"><inkml:inkSource xml:id="src0"><inkml:traceFormat>
        <inkml:channel name="X" type="integer" max="32767" units="himetric"/>
        <inkml:channel name="Y" type="integer" max="32767" units="himetric"/>
        <inkml:channel name="F" type="integer" max="32767" units="dev"/>
      </inkml:traceFormat></inkml:inkSource></inkml:context>
      <inkml:brush xml:id="br0"><inkml:brushProperty name="width" value="53" units="himetric"/><inkml:brushProperty name="color" value="#FF0000"/></inkml:brush>
      <inkml:brush xml:id="br1"><inkml:brushProperty name="width" value="300" units="himetric"/><inkml:brushProperty name="color" value="#FFFF00"/><inkml:brushProperty name="transparency" value="128"/></inkml:brush>
      </inkml:definitions>
      <inkml:trace contextRef="#ctx0" brushRef="#br0">2540 2540 16384, 5080 2540 32767</inkml:trace>
      <inkml:trace contextRef="#ctx0" brushRef="#br1">2540 5080 0, '10 '0 '0, '10 '0 '0</inkml:trace>
      </inkml:ink>`);
    expect(strokes).toHaveLength(2);
    const [pen, hl] = strokes as [(typeof strokes)[0], (typeof strokes)[0]];
    expect(pen.tool).toBe('PEN');
    expect(pen.color).toBe(0xffff0000);
    // 2540 himetric = 1 inch = 96 px.
    expect(pen.points[0]).toBeCloseTo(96, 2);
    expect(pen.points[3]).toBeCloseTo(192, 2);
    expect(pen.points[5]).toBeCloseTo(1, 2);
    expect(hl.tool).toBe('HIGHLIGHTER');
    expect(hl.points).toHaveLength(9);
    // Differences: 2540, +10, +10 himetric.
    expect(hl.points[6]).toBeCloseTo((2560 * 96) / 2540, 2);
    expect(hl.points[7]).toBeCloseTo(192, 2);
    // What the Kotlin app can read.
    expect(decodeInk(encodeInk(strokes))).toHaveLength(2);
  });

  it('decodes every trace encoding', () => {
    // Second differences: 0, then velocity 5, then acceleration 1 → 0, 5, 11.
    const v = decodeTrace('0 0, \'5 \'0, "1 "0', 2);
    expect(v.map((p) => p[0])).toEqual([0, 5, 11]);
    expect(v.map((p) => p[1])).toEqual([0, 0, 0]);
  });

  it('moves pictures and ink below the text together', () => {
    const image = { url: 'a', x: 100, y: 400, width: 200, height: 100, flow: null };
    const loose = { url: 'b', x: null, y: null, width: null, height: null, flow: null };
    const stroke = { id: '1', tool: 'PEN' as const, color: 0xff000000, width: 2, points: [150, 450, 0.5, 160, 460, 0.5] };
    const { items, ink } = placeOnPage([image, loose], [{ image, file: 'a.jpg', aspect: 0.5 }, { image: loose, file: 'b.png', aspect: 2 }], [stroke], 2);
    // Text ends at 90 + 2 × 34; the picture is the topmost and leftmost thing, so it lands right there.
    expect(items[0]).toMatchObject({ kind: 'IMAGE', x: 24, y: 158, w: 200, h: 100, file: 'a.jpg' });
    expect(ink[0]!.points.slice(0, 2)).toEqual([74, 208]);
    // A picture without a place goes below everything, 320 wide.
    expect(items[1]).toMatchObject({ x: 24, y: 158 + 100 + 24, w: 320, h: 640, file: 'b.png' });
  });
});

describe("Graph's replies", () => {
  it('splits a page with handwriting, and explains errors', () => {
    const body = '--b1\r\nContent-Type: text/html\r\n\r\n<html><body>Hi</body></html>\r\n--b1\r\nContent-Type: application/inkml+xml\r\n\r\n<inkml:ink/>\r\n--b1--';
    const parts = splitMultipart(body, 'b1');
    expect(parts).toHaveLength(2);
    expect(parts[0]![1]).toBe('<html><body>Hi</body></html>');
    expect(parts[1]![0]).toContain('inkml');
    expect(pageParts(body)).toEqual({ html: '<html><body>Hi</body></html>', inkml: '<inkml:ink/>' });
    expect(pageParts('<html><body>Hi</body></html>')).toEqual({ html: '<html><body>Hi</body></html>', inkml: null });
    expect(graphError(401, '{}')).toContain('Sign in again');
    expect(graphError(403, '{"error":{"message":"No access"}}')).toContain('(No access)');
  });
});

describe('importing from OneNote', () => {
  const page = (body: string) => `<html><head><title>T</title></head><body><div style="position:absolute;left:48px;top:115px;width:624px">${body}</div></body></html>`;
  const fake = (fail: Set<string> = new Set()): OneNoteClient & { asked: string[] } => {
    const asked: string[] = [];
    return {
      asked,
      notebooks: async () => [{ id: 'nb1', name: 'Home' }, { id: 'nb2', name: 'Work' }],
      parts: async ({ kind, id }) => {
        asked.push(`${kind} ${id}`);
        if (id === 'nb1') return [{ kind: 'section', id: 's1', name: 'Kitchen' }, { kind: 'group', id: 'g1', name: 'Old' }];
        if (id === 'g1') return [{ kind: 'section', id: 's2', name: 'Garden' }];
        return [{ kind: 'section', id: 's3', name: 'Meetings' }];
      },
      pages: async (section) =>
        section === 's1'
          ? [{ id: 'p1', title: 'Plan', level: 0, order: 0 }, { id: 'p2', title: 'Tile', level: 1, order: 1 }, { id: 'p3', title: 'Paint', level: 0, order: 2 }]
          : [{ id: `${section}-p`, title: '', level: 0, order: 0 }],
      pageContent: async (id) => {
        if (fail.has(id)) throw new GraphError(500, 'OneNote returned an error (500).');
        return {
          html: page(id === 'p1' ? '<p>Plan</p><p data-tag="to-do">Order tile</p><img width="100" height="50" src="https://graph.microsoft.com/v1.0/me/onenote/resources/1/$value" />' : `<p>Text of ${id}</p>`),
          inkml: id === 'p1' ? '<inkml:ink><inkml:trace>2540 2540, 5080 5080</inkml:trace></inkml:ink>' : null,
        };
      },
      resource: async () => undefined,
    };
  };

  it('keeps notebooks, sections, groups and sub-pages, with to-dos, pictures and ink', async () => {
    const platform = await createWebPlatform();
    await openData(platform);
    const store = await startStore(platform);
    const client = fake();
    const progress: string[] = [];
    const result = await importOneNote(
      store, platform, { ...client, resource: async (_, to) => platform.files.write(to, new Uint8Array([1, 2, 3])) },
      [{ notebook: { id: 'nb1', name: 'Home' }, parts: null }, { notebook: { id: 'nb2', name: 'Work' }, parts: [{ kind: 'section', id: 's3', name: 'Meetings' }] }],
      async (bytes) => ({ bytes, extension: 'png', aspect: 0.5 }), (p) => progress.push(`${p.done}/${p.total}`), new AbortController().signal,
    );
    expect(result).toMatchObject({ notes: 5, pictures: 1, pagesMissed: 0, picturesMissed: 0 });
    // Only the chosen section of Work was read.
    expect(client.asked).toEqual(['notebook nb1', 'group g1']);
    expect(progress.at(-1)).toBe('5/5');
    const tree = pageTree(store.get().pages);
    const names = (id: string): unknown[] => tree.children(id).map((p) => (tree.children(p.id).length > 0 ? [p.title, names(p.id)] : p.title));
    const root = tree.byId.get(result.notebookId!)!;
    expect(root.title).toBe('OneNote import');
    expect(names(root.id)).toEqual([
      ['Home', [['Kitchen', [['Plan', ['Tile']], 'Paint']], ['Old', [['Garden', ['Untitled page']]]]]],
      ['Work', [['Meetings', ['Untitled page']]]],
    ]);
    const plan = [...tree.byId.values()].find((p) => p.title === 'Plan')!;
    // The title line is the page's own; the sub-page's link comes after the writing.
    expect((await readBlocks(platform.db, plan.id)).map((b) => `${b.type}:${b.text}`)).toEqual(['TODO:Order tile', 'PAGE:']);
    const [row] = (await platform.db.query('SELECT ink, items FROM pages WHERE id = ?', [plan.id])) as { ink: string; items: string }[];
    expect(decodeInk(row!.ink)).toHaveLength(1);
    const [item] = decodeItems(row!.items)!;
    expect(item).toMatchObject({ kind: 'IMAGE', w: 100, h: 50 });
    expect(await platform.files.list('files/note_images')).toContain(item!.file);
    expect(await platform.files.list('import')).toEqual([]);
  });

  it('brings in pages OneNote won’t send as titles, and stops when cancelled', async () => {
    const platform = await createWebPlatform();
    await openData(platform);
    const store = await startStore(platform);
    const pick = [{ notebook: { id: 'nb2', name: 'Work' }, parts: null }];
    const before = store.get().pages.length;
    const stop = new AbortController();
    stop.abort();
    await expect(importOneNote(store, platform, fake(), pick, async () => null, () => undefined, stop.signal)).rejects.toThrow('Cancelled');
    expect(store.get().pages).toHaveLength(before);

    // The second try comes a minute later; the wait is the client's to cut short.
    const realTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((f: () => void) => realTimeout(f, 0)) as typeof setTimeout;
    try {
      const result = await importOneNote(store, platform, fake(new Set(['s3-p'])), pick, async () => null, () => undefined, new AbortController().signal);
      expect(result).toMatchObject({ notes: 1, pagesMissed: 1, error: 'OneNote returned an error (500).' });
      expect(oneNoteSummary(result)).toContain('1 page came in as titles only');
      expect(pageTree(store.get().pages).byId.get(result.notebookId!)!.title).toBe('Work');
    } finally {
      globalThis.setTimeout = realTimeout;
    }
  });
});
