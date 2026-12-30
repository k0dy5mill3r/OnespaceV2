import type { Drawing } from '../../data/export/notes';
import { boundsOf, inkColor, strokePath, type Stroke } from '../../data/notes/ink';
import { scaleTo, toBytes } from '../pictures';

/** Draws strokes as they look on light paper. */
export function paintInk(context: CanvasRenderingContext2D, strokes: readonly Stroke[]): void {
  context.save();
  context.lineCap = context.lineJoin = 'round';
  for (const s of strokes) {
    const path = new Path2D(strokePath(s));
    const marks = s.tool === 'HIGHLIGHTER';
    context.globalAlpha = marks ? 0.32 : 1;
    context.lineWidth = s.width;
    context.strokeStyle = context.fillStyle = inkColor(s.color, false);
    if (marks) context.stroke(path);
    else context.fill(path);
  }
  context.restore();
}

export const drawing: Drawing = {
  async ink(strokes) {
    const box = boundsOf(strokes);
    if (!box) return null;
    // Handwriting beside the red line is left of the page's corner.
    const left = Math.min(0, box.left < 0 ? box.left - 4 : 0);
    const right = Math.max(1, box.right + 24) - left;
    const bottom = Math.max(1, box.bottom + 24);
    // Sharp, but never so big that a long page runs out of memory.
    const scale = Math.min(2, Math.sqrt(16e6 / (right * bottom)), 16384 / bottom, 4096 / right);
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.floor(right * scale)), height: Math.max(1, Math.floor(bottom * scale)) });
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.scale(scale, scale);
    context.translate(-left, 0);
    paintInk(context, strokes);
    return { bytes: await toBytes(canvas, 'image/png'), width: canvas.width, height: canvas.height, shown: right };
  },
  async picture(bytes) {
    const extension = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'png' : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'jpg' : null;
    if (!extension) {
      const made = await scaleTo(4096)(bytes);
      return made && drawing.picture(made.bytes).then((p) => p && { ...p, converted: made.bytes });
    }
    const image = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>])).catch(() => null);
    if (!image) return null;
    const { width, height } = image;
    image.close();
    return { width, height, extension, converted: null };
  },
};
