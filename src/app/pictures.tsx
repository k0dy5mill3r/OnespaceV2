import { useEffect, useState } from 'react';
import type { ScalePicture } from '../data/import/notes';
import { newId } from '../data/model';
import type { Platform } from '../platform';
import { useSession } from './session';
import { report, show } from './ui/host';
import { IconButton, Modal } from './ui/overlays';

/** Pictures are stored small and upright, like the Kotlin app does, so they never depend on the original. */

const EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic'];
const PICKED = 'import/pictures';

export const toBytes = async (canvas: HTMLCanvasElement, type: string, quality?: number) => {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  if (!blob) throw new Error('This device ran out of memory for that picture.');
  return new Uint8Array(await blob.arrayBuffer());
};

function draw(image: ImageBitmap, width: number, height: number): CanvasRenderingContext2D {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: width <= 64 })!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  return context;
}

export const scaleTo = (maxSide: number): ScalePicture => async (bytes) => {
  const image = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]), { imageOrientation: 'from-image' }).catch(() => null);
  if (!image) return null;
  try {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const sample = draw(image, 64, 64).getImageData(0, 0, 64, 64).data;
    const seeThrough = sample.some((value, i) => i % 4 === 3 && value < 250);
    const { canvas } = draw(image, width, height);
    return {
      bytes: await (seeThrough ? toBytes(canvas, 'image/png') : toBytes(canvas, 'image/jpeg', 0.88)),
      extension: seeThrough ? 'png' : 'jpg',
      aspect: height / width,
    };
  } finally {
    image.close();
  }
};

export interface StoredPicture {
  file: string;
  /** Height divided by width. */
  aspect: number;
}

export async function storePicture({ files }: Platform, bytes: Uint8Array, dir: string, maxSide = 2048): Promise<StoredPicture | null> {
  const scaled = await scaleTo(maxSide)(bytes);
  if (!scaled) return null;
  const file = `${newId()}.${scaled.extension}`;
  await files.write(`${dir}/${file}`, scaled.bytes);
  return { file, aspect: scaled.aspect };
}

/** Lets the person choose pictures and keeps copies in `dir`. */
export async function pickPictures(platform: Platform, dir: string, maxSide?: number): Promise<StoredPicture[]> {
  const { files } = platform;
  await files.remove(PICKED);
  try {
    const stored: StoredPicture[] = [];
    let unreadable = 0;
    for (const name of await files.importFiles(PICKED, { title: 'Pictures', extensions: EXTENSIONS })) {
      const picture = await storePicture(platform, await files.read(`${PICKED}/${name}`), dir, maxSide);
      if (picture) stored.push(picture);
      else unreadable++;
    }
    if (unreadable > 0) report(`${unreadable === 1 ? 'One picture is' : `${unreadable} pictures are`} in a format this device can't read. Save as JPEG or PNG and try again.`);
    return stored;
  } finally {
    await files.remove(PICKED);
  }
}

const urls = new Map<string, Promise<string>>();

export function Picture({ path, alt = '', className = '', aspect }: { path: string; alt?: string; className?: string; aspect?: number }) {
  const { platform } = useSession();
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let current = true;
    const found = urls.get(path) ?? platform.files.url(path);
    urls.set(path, found);
    found.then(
      (u) => current && setUrl(u),
      () => {
        urls.delete(path);
        if (current) setMissing(true);
      },
    );
    return () => {
      current = false;
    };
  }, [platform, path]);
  const style = aspect ? { aspectRatio: String(1 / aspect) } : undefined;
  if (missing) {
    return (
      <span className={`grid place-items-center bg-tile p-2 text-center text-sm text-on-surface-variant ${className}`} style={style}>
        Picture not found
      </span>
    );
  }
  return url ? (
    <img src={url} alt={alt} draggable={false} loading="lazy" className={className} style={style} onError={() => setMissing(true)} />
  ) : (
    <span className={`block bg-tile ${className}`} style={style} />
  );
}

export function viewPicture(path: string, alt = 'Picture'): void {
  show((close) => (
    <Modal className="overlay-viewer" label={alt} onClose={close}>
      <button type="button" aria-label="Close picture" onClick={close} className="grid h-full w-full place-items-center p-4">
        <Picture path={path} alt={alt} className="max-h-[calc(100dvh-2rem)] max-w-full rounded-xl object-contain" />
      </button>
      <IconButton icon="close" label="Close" onClick={close} className="absolute top-[calc(env(safe-area-inset-top)+0.75rem)] right-3 bg-black/50 text-white" />
    </Modal>
  ));
}
