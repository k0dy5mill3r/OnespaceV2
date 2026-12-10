/** A web address for text that is nothing but one, adding https:// when it's missing. */
export function normalizeUrl(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  const url = /^https?:\/\//i.test(t) ? t : /^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(\/.*)?$/i.test(t) ? `https://${t}` : null;
  return url !== null && URL.canParse(url) ? url : null;
}

export const siteName = (url: string): string => (URL.canParse(url) ? new URL(url).hostname.replace(/^(www|m)\./, '') : url);
