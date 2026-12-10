/** Text boxes and pictures placed freely on a note, in the JSON the Kotlin app stores in `pages.items`. */
export interface NoteItem {
  id: string;
  kind: 'TEXT' | 'IMAGE';
  x: number;
  y: number;
  w: number;
  /** 0 for text boxes, which are as tall as their text. */
  h: number;
  text: string;
  file: string;
}

/** Null when the text isn't a list of items this app understands; leave it alone then. */
export function decodeItems(data: string): NoteItem[] | null {
  if (!data.trim()) return [];
  try {
    const { items = [] } = JSON.parse(data) as { items?: NoteItem[] };
    return items.map((i) => ({ ...i, h: i.h ?? 0, text: i.text ?? '', file: i.file ?? '' }));
  } catch {
    return null;
  }
}

export const encodeItems = (items: readonly NoteItem[]): string => (items.length === 0 ? '' : JSON.stringify({ items }));

export const imageFilesIn = (data: string): string[] => (decodeItems(data) ?? []).filter((i) => i.kind === 'IMAGE').map((i) => i.file);

/** Spreads out pictures an early OneNote import stacked exactly on top of each other. */
export function unstackImages(items: NoteItem[]): NoteItem[] {
  const next = new Map<string, number>();
  return items.map((item) => {
    if (item.kind !== 'IMAGE') return item;
    const spot = `${item.x},${item.y}`;
    const y = next.get(spot) ?? item.y;
    next.set(spot, y + item.h + 12);
    return y === item.y ? item : { ...item, y };
  });
}
