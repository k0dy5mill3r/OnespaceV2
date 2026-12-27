/** A web address for text that is nothing but one, adding https:// when it's missing. */
export function normalizeUrl(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  const url = /^https?:\/\//i.test(t) ? t : /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/.*)?$/i.test(t) ? `https://${t}` : null;
  return url !== null && URL.canParse(url) ? url : null;
}

export const siteName = (url: string): string => (URL.canParse(url) ? new URL(url).hostname.replace(/^(www|m)\./, '') : url);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
const decode = (text: string) =>
  text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
/** Text from HTML: no tags, entities read, one space between words, not too long for a line. */
const textOf = (html: string) => {
  const text = decode(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  return text.length > 200 ? `${text.slice(0, 199).trimEnd()}…` : text;
};
const sameAddress = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

/**
 * The words of a copied link: browsers copy an address as `<a href="…">Page title</a>` beside the plain address.
 * Null when the copy has no link to `url`, or its words are only the address again.
 */
export function anchorTitle(html: string, url: string): string | null {
  for (const [, href, inner] of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'[^']*')[^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    if (href === undefined || !sameAddress(decode(href).trim(), url)) continue;
    const title = textOf(inner ?? '');
    if (title && !sameAddress(title, url) && normalizeUrl(title) !== url) return title;
  }
  return null;
}

/** A page's own name, from the start of its HTML: what it gives for sharing (`og:title`), or else its `<title>`. */
export function pageTitle(html: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/\b(?:property|name)\s*=\s*["']?(?:og|twitter):title\b/i.test(tag)) continue;
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const title = content && textOf(content[1] ?? content[2] ?? '');
    if (title) return title;
  }
  const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  return (title && textOf(title[1] ?? '')) || null;
}

const looked = new Map<string, Promise<string | null>>();
/**
 * A page's title, asked for once per address while the app runs. Null offline, where the site refuses (CORS in browsers)
 * or when its page has none; then it's asked again the next time.
 */
export function lookUpTitle(webPage: (url: string) => Promise<string | null>, url: string): Promise<string | null> {
  let found = looked.get(url);
  if (!found) {
    found = webPage(url).then((html) => (html ? pageTitle(html) : null), () => null);
    looked.set(url, found);
    void found.then((title) => title ?? looked.delete(url));
  }
  return found;
}

/** A name to show for an address until the page's own is known, or when it can't be: words from its path, or the site. */
export function titleFromUrl(url: string): string {
  if (!URL.canParse(url)) return url;
  const parts = new URL(url).pathname.split('/').map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  const words = (p: string) => p.replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').trim();
  // Words with spaces between them are a name; a code like "dp" or "B0C1X2Y3Z4" isn't.
  const named = parts.map(words).filter((p) => /\s/.test(p) && /[a-z]{2}/i.test(p));
  const name = named.sort((a, b) => b.length - a.length)[0] ?? parts.map(words).reverse().find((p) => p.length > 2 && /[a-z]{3}/.test(p) && !/\d/.test(p));
  return name ? name[0]!.toUpperCase() + name.slice(1) : siteName(url);
}
