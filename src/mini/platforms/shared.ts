import type { ImageType } from '../../core/types';
import { normalizePlatformMime } from '../../core/validation';

export interface MiniCanvasImage {
  src: string;
  width?: number;
  height?: number;
  onload?: () => void;
  onerror?: (error: unknown) => void;
}

export interface MiniCanvasContext {
  drawImage(image: MiniCanvasImage, dx: number, dy: number, dw: number, dh: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;
  fillStyle: string;
}

export interface MiniCanvas {
  width: number;
  height: number;
  getContext(type: '2d'): MiniCanvasContext | null;
  createImage(): MiniCanvasImage;
  requestAnimationFrame?(callback: () => void): number;
}

export function hasBrowserDocument(): boolean {
  return typeof (globalThis as { document?: unknown }).document !== 'undefined';
}

export function toPlatformError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (error && typeof error === 'object') {
    const value = error as { errMsg?: unknown; errorMessage?: unknown; message?: unknown };
    const message = value.errMsg ?? value.errorMessage ?? value.message;
    if (typeof message === 'string' && message.length > 0) return new Error(message);
  }
  return new Error(String(error));
}

export function mimeToCanvasFileType(mime: ImageType): 'jpg' | 'png' {
  return mime === 'image/png' ? 'png' : 'jpg';
}

export function normalizeCanvasMime(mime: string | undefined, fallback: ImageType): ImageType {
  return normalizePlatformMime(mime) ?? fallback;
}

export function loadCanvasImage(canvas: MiniCanvas, src: string): Promise<MiniCanvasImage> {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    image.onload = () => resolve(image);
    image.onerror = (error) => reject(error instanceof Error ? error : new Error('Failed to load canvas image'));
    image.src = src;
  });
}

export function waitForCanvasFrame(canvas: MiniCanvas): Promise<void> {
  return new Promise((resolve) => {
    if (typeof canvas.requestAnimationFrame === 'function') {
      canvas.requestAnimationFrame(() => resolve());
    } else {
      const schedule = (globalThis as { setTimeout?: (callback: () => void, timeout?: number) => unknown }).setTimeout;
      if (schedule) schedule(resolve, 0);
      else resolve();
    }
  });
}

/**
 * Draw an image with the common EXIF orientation values. Platforms that already
 * apply orientation in createImage/drawImage may need this disabled; the
 * adapters only pass orientation for canvas strategies.
 */
export function drawOrientedImage(
  context: MiniCanvasContext,
  image: MiniCanvasImage,
  orientation: string | undefined,
  width: number,
  height: number,
  backgroundColor: string
): void {
  context.clearRect(0, 0, width, height);
  context.fillStyle = backgroundColor;
  context.fillRect(0, 0, width, height);
  context.save();

  switch (orientation) {
    case 'down':
    case 'down-mirrored':
      context.translate(width, height);
      context.rotate(Math.PI);
      if (orientation === 'down-mirrored') context.scale(-1, 1);
      context.drawImage(image, 0, 0, width, height);
      break;
    case 'left':
    case 'left-mirrored':
      context.translate(0, height);
      context.rotate(-Math.PI / 2);
      if (orientation === 'left-mirrored') context.scale(-1, 1);
      context.drawImage(image, 0, 0, height, width);
      break;
    case 'right':
    case 'right-mirrored':
      context.translate(width, 0);
      context.rotate(Math.PI / 2);
      if (orientation === 'right-mirrored') context.scale(-1, 1);
      context.drawImage(image, 0, 0, height, width);
      break;
    case 'up-mirrored':
      context.translate(width, 0);
      context.scale(-1, 1);
      context.drawImage(image, 0, 0, width, height);
      break;
    default:
      context.drawImage(image, 0, 0, width, height);
      break;
  }

  context.restore();
}

export function resetCanvas(canvas: MiniCanvas): void {
  canvas.width = 1;
  canvas.height = 1;
}
