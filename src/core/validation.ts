import { IMAGE_TYPES } from './presets';
import type { ImageType } from './types';

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

export function assertFiniteNumber(value: unknown, name: string, min: number, max = Infinity): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${name} must be a finite number between ${min} and ${max}`);
  }
}

export function normalizeMime(mime: string): ImageType | undefined {
  if (mime === 'image/jpg') return 'image/jpeg';
  return IMAGE_TYPES.includes(mime as ImageType) ? (mime as ImageType) : undefined;
}

/** Map the short type names returned by mini-program image APIs to MIME types. */
export function normalizePlatformMime(type: string | undefined): ImageType | undefined {
  if (!type) return undefined;
  const normalized = type.toLowerCase();
  if (normalized === 'jpg' || normalized === 'jpeg' || normalized === 'image/jpg') return 'image/jpeg';
  if (normalized === 'png' || normalized === 'image/png') return 'image/png';
  if (normalized === 'webp' || normalized === 'image/webp') return 'image/webp';
  if (normalized === 'avif' || normalized === 'image/avif') return 'image/avif';
  return normalizeMime(type);
}

export function inferMimeFromPath(path: string): ImageType | undefined {
  const clean = path.split(/[?#]/)[0] ?? path;
  const dotIndex = clean.lastIndexOf('.');
  if (dotIndex < 0) return undefined;
  return normalizePlatformMime(clean.slice(dotIndex + 1));
}

export function replaceFileExtension(name: string, mime: ImageType): string {
  const extension: Record<ImageType, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/avif': 'avif'
  };
  const dotIndex = name.lastIndexOf('.');
  const baseName = dotIndex > 0 ? name.slice(0, dotIndex) : name || 'image';
  return `${baseName}.${extension[mime]}`;
}
