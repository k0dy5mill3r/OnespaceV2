import { describe, expect, it } from 'vitest';
import { parseHtml } from './html';
import { convertOneNoteHtml } from './onenotePage';
import { isTrackingPixel, sanitizeHtml } from './sanitize';

describe('sanitizeHtml', () => {
  it('drops elements that run code or load pages, with their content', () => {
    const clean = sanitizeHtml(
      '<p>Keep</p><script>alert(1)</script><iframe src="https://evil.test">x</iframe><object data="a.swf">fallback</object><embed src="b"><svg onload="x()"><text>s</text></svg><SCRIPT type="text/javascript">bad()</SCRIPT><script>never closed',
    );
    expect(clean).toBe('<p>Keep</p>');
  });

  it('drops event handlers and script addresses, keeping everything else', () => {
    const clean = sanitizeHtml(
      `<p onclick="steal()" class="a">x</p><a href="javascript:alert(1)">l</a><a href=' jav&#x09;ascript:x'>m</a><img src="data:text/html;base64,AA"><img src="data:image/png;base64,AA" ONERROR=x()><a href="https://ok.test">ok</a>`,
    );
    expect(clean).not.toMatch(/onclick|onerror|javascript|text\/html/i);
    expect(clean).toContain('<p class="a">');
    expect(clean).toContain('<img src="data:image/png;base64,AA">');
    expect(clean).toContain('href="https://ok.test"');
  });

  it('drops remote tracking pixels but not real pictures', () => {
    expect(isTrackingPixel('<img src="https://t.test/p.gif" width="1" height="1">')).toBe(true);
    expect(isTrackingPixel('<img src="//t.test/p.gif" style="display:none">')).toBe(true);
    expect(isTrackingPixel('<img src="http://t.test/p.gif" style="width: 1px; height: 1px">')).toBe(true);
    expect(isTrackingPixel('<img src="https://graph.test/res/1" width="640" height="480">')).toBe(false);
    expect(isTrackingPixel('<img src="images/1x1.gif" width="1">')).toBe(false);
    expect(sanitizeHtml('<p>a<img src="https://t.test/o.gif" width=1 height=1>b</p>')).toBe('<p>ab</p>');
  });

  it('is applied by the HTML and OneNote importers', () => {
    expect(parseHtml('<p>Hello</p><script>document.cookie</script><iframe>frame text</iframe>').map((b) => b.text)).toEqual(['Hello']);
    const page = convertOneNoteHtml('<body><p>Note</p><img src="https://track.test/p" width="1" height="1"><img src="https://graph.microsoft.com/v1.0/me/onenote/resources/1/$value" width="300" height="200"><object data="x">fallback</object></body>');
    expect(page.images.map((i) => i.url)).toEqual(['https://graph.microsoft.com/v1.0/me/onenote/resources/1/$value']);
    expect(page.blocks.map((b) => b.text)).toEqual(['Note']);
  });
});
