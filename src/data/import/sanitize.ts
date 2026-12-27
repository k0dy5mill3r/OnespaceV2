/**
 * Cleans HTML from imported notes before anything reads it: elements that run code or load other pages go with their
 * content, event handlers and script addresses go, and remote pictures that are only tracking pixels go.
 * Importers keep only text and pictures, so this never removes writing a person would want.
 */

const DANGEROUS = ['script', 'iframe', 'frameset', 'object', 'embed', 'applet', 'noscript', 'template', 'svg', 'math'];
/** Tags dropped, content kept. */
const VOID = ['link', 'meta', 'base', 'param', 'source', 'track', 'frame', 'form', '/form', 'button', '/button'];
const SCRIPTED = /^\s*(?:javascript|vbscript|livescript|data\s*:\s*(?!image\/(?:png|jpe?g|gif|webp|bmp)[;,]))/i;

const attribute = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};

const size = (tag: string, name: string): number | null => {
  const direct = attribute(tag, name);
  const css = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([\\d.]+)\\s*px`, 'i').exec(attribute(tag, 'style') ?? '')?.[1];
  const n = Number(direct ?? css ?? NaN);
  return Number.isFinite(n) ? n : null;
};

/** A picture from another server that nobody would see: 2 px or less, or hidden. */
export function isTrackingPixel(tag: string): boolean {
  const src = (attribute(tag, 'src') ?? attribute(tag, 'data-fullres-src') ?? '').trim();
  if (!/^(?:https?:)?\/\//i.test(src)) return false;
  const w = size(tag, 'width');
  const h = size(tag, 'height');
  const style = (attribute(tag, 'style') ?? '').toLowerCase();
  return (w !== null && w <= 2) || (h !== null && h <= 2) || /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0*)?(?:;|$)/.test(style);
}

export function sanitizeHtml(html: string): string {
  let out = html.replace(/<!--.*?-->/gs, (c) => (c.includes('[if') ? '' : c));
  for (const name of DANGEROUS) {
    // With their content; one left open runs to the end.
    out = out.replace(new RegExp(`<${name}\\b[^>]*>(?:.*?</${name}\\s*>|.*$)`, 'gis'), '');
    out = out.replace(new RegExp(`</?${name}\\b[^>]*>`, 'gi'), '');
  }
  out = out.replace(new RegExp(`<(?:${VOID.join('|')})\\b[^>]*>`, 'gi'), '');
  return out.replace(/<([a-zA-Z][\w:-]*)(\s[^>]*)?>/g, (whole, name: string, attrs: string | undefined) => {
    if (name.toLowerCase() === 'img' && isTrackingPixel(whole)) return '';
    if (!attrs) return whole;
    const kept = attrs
      // Event handlers, whatever their quoting.
      .replace(/\s(?:on[a-z]+|formaction|srcdoc)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s(href|src|data-fullres-src|xlink:href|action|background|poster)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (attr, _n: string, value: string) =>
        SCRIPTED.test(value.replace(/^["']|["']$/g, '').replace(/&#x?0*(?:9|a|d|10|13);|[\t\n\r]/gi, '')) ? '' : attr,
      );
    return `<${name}${kept}>`;
  });
}
