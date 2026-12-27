import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebPlatform } from '../platform/web';
import { pageAddress } from '../platform/shared';
import { anchorTitle, lookUpTitle, pageTitle, titleFromUrl } from './notes/links';

const AMAZON = 'https://www.amazon.com/Anker-Portable-Charger-Battery-Compatible/dp/B0C1X2Y3Z4?th=1';

describe('link titles', () => {
  it('reads the title a browser copies with an address', () => {
    const edge = `<html><body><!--StartFragment--><a href="${AMAZON.replace('&', '&amp;')}">Amazon.com: Anker Portable Charger &amp; Battery</a><!--EndFragment--></body></html>`;
    expect(anchorTitle(edge, AMAZON)).toBe('Amazon.com: Anker Portable Charger & Battery');
    expect(anchorTitle('<a href="https://example.com/">https://example.com/</a>', 'https://example.com')).toBeNull();
    expect(anchorTitle('<a href="https://other.com">Other</a>', 'https://example.com')).toBeNull();
    expect(anchorTitle('', 'https://example.com')).toBeNull();
  });

  it("finds a page's own name in its head", () => {
    expect(pageTitle('<head><meta content="Shared &#8211; name" property="og:title"><title>Tab</title>')).toBe('Shared – name');
    expect(pageTitle('<head><title>\n  Kitchen   remodel | Blog </title></head>')).toBe('Kitchen remodel | Blog');
    expect(pageTitle('<head></head><body>Hi')).toBeNull();
  });

  it('makes a readable name from the address meanwhile', () => {
    expect(titleFromUrl(AMAZON)).toBe('Anker Portable Charger Battery Compatible');
    expect(titleFromUrl('https://www.example.com/blog/kitchen_remodel.html')).toBe('Kitchen remodel');
    expect(titleFromUrl('https://www.example.com/')).toBe('example.com');
    expect(titleFromUrl('https://youtu.be/dQw4w9WgXcQ')).toBe('youtu.be');
  });

  it('looks a title up once, and again after it failed', async () => {
    const webPage = vi.fn(async (url: string) => (url.includes('ok') ? '<title>Found</title>' : null));
    expect(await lookUpTitle(webPage, 'https://ok.example.com')).toBe('Found');
    expect(await lookUpTitle(webPage, 'https://ok.example.com')).toBe('Found');
    expect(webPage).toHaveBeenCalledTimes(1);
    expect(await lookUpTitle(webPage, 'https://offline.example.com')).toBeNull();
    await Promise.resolve();
    expect(await lookUpTitle(async () => Promise.reject(new Error('offline')), 'https://offline.example.com')).toBeNull();
  });
});

describe('asking a page in a browser', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives null when the site refuses (CORS) or for a local address', async () => {
    const platform = await createWebPlatform();
    const fetch = vi.fn(async () => Promise.reject(new TypeError('Failed to fetch')));
    vi.stubGlobal('fetch', fetch);
    expect(await platform.webPage('https://www.amazon.com/dp/B0C1X2Y3Z4')).toBeNull();
    expect(await platform.webPage('http://192.168.1.4/admin')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<head><title>Open</title></head><body>long', { headers: { 'content-type': 'text/html' } })));
    expect(await platform.webPage('https://example.com')).toBe('<head><title>Open</title>');
  });

  it('only lets internet addresses through', () => {
    for (const url of ['http://localhost:1420', 'http://127.0.0.1', 'http://10.0.0.2', 'http://[::1]/', 'http://printer.local', 'http://nas', 'https://u:p@example.com', 'ftp://example.com']) {
      expect(pageAddress(url)).toBeNull();
    }
    expect(pageAddress('https://www.amazon.com/dp/1')).toBe('https://www.amazon.com/dp/1');
  });
});
