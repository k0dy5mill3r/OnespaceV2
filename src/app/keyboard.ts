/**
 * iOS lays its keyboard over the page and slides the whole page up, header and toolbar included. This keeps the page still and gives
 * the keyboard's height to the styles as `--keyboard`, so the layout ends above it. Other systems shrink the window themselves.
 */
export function followKeyboard(viewport: VisualViewport | null = window.visualViewport): () => void {
  if (!viewport) return () => {};
  const root = document.documentElement;
  let last = 0;
  const update = () => {
    // Zoomed in, the visible part is smaller without any keyboard.
    if (viewport.scale > 1.01) return;
    const height = Math.max(0, Math.round(root.clientHeight - viewport.height));
    if (height !== last) {
      last = height;
      root.style.setProperty('--keyboard', `${height}px`);
      root.toggleAttribute('data-keyboard', height > 0);
      // The layout just got shorter: keep what's being typed in view.
      if (height > 0) document.activeElement?.scrollIntoView({ block: 'nearest' });
    }
    if (window.scrollY !== 0 || viewport.offsetTop > 0) window.scrollTo(0, 0);
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  update();
  return () => {
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
    root.style.removeProperty('--keyboard');
    root.removeAttribute('data-keyboard');
  };
}
