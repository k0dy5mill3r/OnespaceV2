import { afterEach, expect, test, vi } from 'vitest';
import { followKeyboard } from './keyboard';

afterEach(() => vi.unstubAllGlobals());

test('the layout ends above the iOS keyboard, and the page stays where it was', () => {
  const style = new Map<string, string>();
  const attributes = new Set<string>();
  const scrollIntoView = vi.fn();
  const scrollTo = vi.fn();
  vi.stubGlobal('document', {
    documentElement: {
      clientHeight: 800,
      toggleAttribute: (k: string, on: boolean) => (on ? attributes.add(k) : attributes.delete(k)),
      removeAttribute: (k: string) => attributes.delete(k),
      style: { setProperty: (k: string, v: string) => style.set(k, v), removeProperty: (k: string) => style.delete(k) },
    },
    activeElement: { scrollIntoView },
  });
  vi.stubGlobal('window', { scrollY: 0, scrollTo });
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  const change = (to: Partial<typeof viewport>, event = 'resize') => {
    Object.assign(viewport, to);
    viewport.dispatchEvent(new Event(event));
  };
  const stop = followKeyboard(viewport as unknown as VisualViewport);
  expect(style.size).toBe(0);

  change({ height: 450, offsetTop: 100 });
  expect(style.get('--keyboard')).toBe('350px');
  expect(attributes.has('data-keyboard')).toBe(true);
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith(0, 0);

  // Zooming isn't a keyboard.
  change({ height: 300, scale: 1.5 });
  expect(style.get('--keyboard')).toBe('350px');

  change({ height: 800, offsetTop: 0, scale: 1 });
  expect(style.get('--keyboard')).toBe('0px');
  expect(attributes.size).toBe(0);
  stop();
  expect(style.size).toBe(0);
});
