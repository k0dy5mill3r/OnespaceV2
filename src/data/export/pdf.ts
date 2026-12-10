/** Writes a PDF of pages drawn elsewhere, each one picture with its text laid over it unseen, so it can be searched and copied. */

/** A4, in points. */
export const PAGE_WIDTH = 595;
export const PAGE_HEIGHT = 842;

export interface PdfText {
  text: string;
  /** Points from the top left; `y` is the line the letters stand on. */
  x: number;
  y: number;
  width: number;
  size: number;
}
export interface PdfPage {
  jpeg: Uint8Array;
  /** The picture's size in pixels. */
  width: number;
  height: number;
  text: PdfText[];
}

/** Characters above 0x7f that PDF's standard fonts know outside Latin-1. */
const WIN_ANSI: Record<string, number> = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };

const hexText = (text: string): string =>
  [...text]
    .map((ch) => {
      const code = WIN_ANSI[ch] ?? ch.codePointAt(0)!;
      return (code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI[ch] ? code : 0x20;
    })
    .map((code) => code.toString(16).padStart(2, '0'))
    .join('');

const n = (value: number) => String(Math.round(value * 100) / 100);

export function writePdf(title: string, pages: readonly PdfPage[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let length = 0;
  const offsets: number[] = [];
  const put = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, dictionary: string, stream?: Uint8Array) => {
    offsets[id] = length;
    put(`${id} 0 obj\n${dictionary}\n`);
    if (stream) {
      put('stream\n');
      put(stream);
      put('\nendstream\n');
    }
    put('endobj\n');
  };

  put('%PDF-1.4\n');
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  // 1 is the catalog, 2 the page list, 3 the font, 4 the title. Then three for each page.
  const idOf = (page: number) => 5 + page * 3;
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${idOf(i)} 0 R`).join(' ')}] >>`);
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  const utf16 = [...`﻿${title}`].flatMap((ch) => ch.split('')).map((unit) => unit.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  object(4, `<< /Title <${utf16}> /Producer (Onespace) >>`);
  pages.forEach((page, i) => {
    const id = idOf(i);
    const text = page.text.flatMap(({ text: line, x, y, width, size }) => {
      // Every letter of Courier is 0.6 wide, so one stretch makes the line fit what's drawn.
      const natural = [...line].length * 0.6 * size;
      return line.trim() ? [`/F ${n(size)} Tf ${n((width / natural) * 100)} Tz 1 0 0 1 ${n(x)} ${n(PAGE_HEIGHT - y)} Tm <${hexText(line)}> Tj`] : [];
    });
    const content = encoder.encode(`q ${PAGE_WIDTH} 0 0 ${PAGE_HEIGHT} 0 0 cm /I Do Q\nBT 3 Tr\n${text.join('\n')}\nET`);
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Contents ${id + 1} 0 R /Resources << /Font << /F 3 0 R >> /XObject << /I ${id + 2} 0 R >> >> >>`);
    object(id + 1, `<< /Length ${content.length} >>`, content);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`, page.jpeg);
  });
  const table = length;
  const count = idOf(pages.length);
  put(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Where to end each page so that lines of text and small pictures stay whole. Returns the ends. */
export function pageEnds(spans: readonly { top: number; bottom: number }[], total: number, first: number, others: number): number[] {
  const ends: number[] = [];
  let start = 0;
  while (start < total) {
    const room = ends.length === 0 ? first : others;
    let end = start + room;
    if (end < total) {
      for (let cut = spans.find((s) => s.top < end && s.bottom > end && s.bottom - s.top < room / 2); cut && cut.top > start + room / 2; ) {
        end = cut.top;
        cut = spans.find((s) => s.top < end && s.bottom > end && s.bottom - s.top < room / 2);
      }
    }
    ends.push(Math.min(end, total));
    start = end;
  }
  return ends;
}
