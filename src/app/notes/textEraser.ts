import { noteZoom } from './zoom';

/**
 * Finds the typed letters a pen passes over, on lines and in text boxes. Nothing is deleted before the pen lifts: the
 * text would close up under it, and the next letters would slide into its way.
 */
export interface TextEraser {
  /** The pen touches here, on the page. */
  touch(x: number, y: number): void;
  /** SVG path data over what has been touched, to fade it. */
  shape(): string;
  /** What to delete: parts of the text, by block or text box. */
  cuts(): Cuts;
}
export type Cuts = ReadonlyMap<string, readonly (readonly [start: number, end: number])[]>;

/** How far around its tip the pen takes letters. */
const REACH = 4;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface Letter extends Box {
  start: number;
  end: number;
}

const touches = (b: Box, x: number, y: number) => Math.hypot(x - Math.min(Math.max(x, b.left), b.right), y - Math.min(Math.max(y, b.top), b.bottom)) <= REACH;
/** Where something on the screen is on the page, at its usual size. */
const onPage = (b: DOMRect, page: DOMRect): Box => {
  const zoom = noteZoom();
  return { left: (b.left - page.left) / zoom, top: (b.top - page.top) / zoom, right: (b.right - page.left) / zoom, bottom: (b.bottom - page.top) / zoom };
};
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Where each letter of a text field is. Browsers don't tell for a field, so the same text is laid over it unseen for a
 * moment: `.grow-text` already gives both the same font, width and wrapping.
 */
function lettersIn(field: HTMLTextAreaElement, page: DOMRect): Letter[] {
  const copy = document.createElement('div');
  copy.style.cssText = 'grid-area:1/1;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere;visibility:hidden;pointer-events:none';
  const text = document.createTextNode(field.value);
  copy.append(text);
  field.parentElement!.append(copy);
  const range = document.createRange();
  const letters: Letter[] = [];
  for (const { segment, index } of graphemes.segment(field.value)) {
    // Erasing the end of a line of code would join it to the next.
    if (segment === '\n') continue;
    range.setStart(text, index);
    range.setEnd(text, index + segment.length);
    const box = range.getBoundingClientRect();
    if (box.height > 0) letters.push({ start: index, end: index + segment.length, ...onPage(box, page) });
  }
  copy.remove();
  return letters;
}

export function textEraser(sheet: HTMLElement): TextEraser {
  const page = sheet.getBoundingClientRect();
  const fields = [...sheet.querySelectorAll<HTMLTextAreaElement>('[data-block]:not([hidden]) textarea, textarea[data-item]')].map((field) => {
    const box = onPage(field.getBoundingClientRect(), page);
    return { field, id: field.dataset.item ?? field.closest<HTMLElement>('[data-block]')!.dataset.block!, box, letters: null as Letter[] | null, gone: new Set<Letter>() };
  });
  return {
    touch(x, y) {
      for (const f of fields) {
        if (!f.field.value || !touches(f.box, x, y)) continue;
        f.letters ??= lettersIn(f.field, page);
        for (const letter of f.letters) if (touches(letter, x, y)) f.gone.add(letter);
      }
    },
    shape: () => fields.flatMap((f) => [...f.gone]).map((l) => `M${l.left} ${l.top}H${l.right}V${l.bottom}H${l.left}z`).join(''),
    cuts: () => new Map(fields.filter((f) => f.gone.size > 0).map((f) => [f.id, [...f.gone].map((l) => [l.start, l.end] as const)])),
  };
}
