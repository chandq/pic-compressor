import {
  DEFAULT_MAX_CANVAS_DIMENSION,
  DEFAULT_MAX_ITERATIONS,
  IMAGE_COMPRESSION_PRESETS,
  IMAGE_TYPES
} from '../core/presets';
import type { ImageCompressionPreset, ImageType } from '../core/types';
import { assertFiniteNumber, isObject } from '../core/validation';
import type { IMiniAbortSignal, IMiniCompressOptions, MiniStrategy } from './types';

export interface NormalizedMiniOptions {
  preset: ImageCompressionPreset;
  quality: number;
  mime: ImageType;
  maxWidth: number | undefined;
  maxHeight: number | undefined;
  minFileSizeKB: number;
  maxPixels: number;
  maxCanvasDimension: number;
  preserveLongImage: boolean;
  targetFileSizeKB: number | undefined;
  minQuality: number;
  maxIterations: number;
  concurrency: number;
  keepOriginalIfLarger: boolean;
  strictMime: boolean;
  backgroundColor: string;
  strategy: MiniStrategy;
  readBytes: boolean;
  onProgress: ((progress: number) => void) | undefined;
  signal: IMiniAbortSignal | undefined;
  name: string | undefined;
}

const STRATEGIES: MiniStrategy[] = ['auto', 'native', 'canvas'];

export function normalizeMiniOptions(options: IMiniCompressOptions): NormalizedMiniOptions {
  const value: IMiniCompressOptions = isObject(options) ? options : {};
  const {
    preset = 'balanced',
    quality: configuredQuality,
    mime = 'image/jpeg',
    maxWidth,
    maxHeight,
    maxSize,
    minFileSizeKB = 50,
    maxPixels: configuredMaxPixels,
    maxCanvasDimension = DEFAULT_MAX_CANVAS_DIMENSION,
    preserveLongImage: configuredPreserveLongImage,
    targetFileSizeKB: configuredTargetFileSizeKB,
    minQuality: configuredMinQuality,
    maxIterations = DEFAULT_MAX_ITERATIONS,
    concurrency = 1,
    keepOriginalIfLarger = true,
    strictMime = false,
    backgroundColor = '#fff',
    strategy = 'auto',
    readBytes = false,
    onProgress,
    signal,
    name
  } = value;

  const presetOptions = IMAGE_COMPRESSION_PRESETS[preset];
  if (!presetOptions) throw new TypeError(`Unsupported image compression preset: ${String(preset)}`);

  const quality = configuredQuality ?? presetOptions.quality;
  const minQuality = configuredMinQuality ?? Math.min(presetOptions.minQuality, quality);
  const maxPixels = configuredMaxPixels ?? presetOptions.maxPixels;
  const targetFileSizeKB =
    configuredTargetFileSizeKB === null ? undefined : (configuredTargetFileSizeKB ?? presetOptions.targetFileSizeKB);
  const hasExplicitDimensions = maxWidth !== undefined || maxHeight !== undefined || maxSize !== undefined;
  const resolvedMaxWidth = hasExplicitDimensions ? (maxWidth ?? maxSize) : presetOptions.maxWidth;
  const resolvedMaxHeight = hasExplicitDimensions ? (maxHeight ?? maxSize) : presetOptions.maxHeight;
  const preserveLongImage =
    configuredPreserveLongImage ?? (!hasExplicitDimensions && !!presetOptions.preserveLongImage);

  assertFiniteNumber(quality, 'quality', 0, 1);
  assertFiniteNumber(minQuality, 'minQuality', 0, 1);
  if (minQuality > quality) throw new RangeError('minQuality must not be greater than quality');
  if (!IMAGE_TYPES.includes(mime)) throw new TypeError(`Unsupported image mime type: ${String(mime)}`);
  if (resolvedMaxWidth !== undefined) assertFiniteNumber(resolvedMaxWidth, 'maxWidth', 1);
  if (resolvedMaxHeight !== undefined) assertFiniteNumber(resolvedMaxHeight, 'maxHeight', 1);
  if (maxSize !== undefined) assertFiniteNumber(maxSize, 'maxSize', 1);
  assertFiniteNumber(minFileSizeKB, 'minFileSizeKB', 0);
  assertFiniteNumber(maxPixels, 'maxPixels', 1);
  assertFiniteNumber(maxCanvasDimension, 'maxCanvasDimension', 1);
  if (targetFileSizeKB !== undefined) assertFiniteNumber(targetFileSizeKB, 'targetFileSizeKB', 1);
  assertFiniteNumber(maxIterations, 'maxIterations', 1);
  assertFiniteNumber(concurrency, 'concurrency', 1);
  if (typeof keepOriginalIfLarger !== 'boolean') {
    throw new TypeError('keepOriginalIfLarger must be a boolean');
  }
  if (typeof strictMime !== 'boolean') throw new TypeError('strictMime must be a boolean');
  if (typeof preserveLongImage !== 'boolean') throw new TypeError('preserveLongImage must be a boolean');
  if (typeof backgroundColor !== 'string') throw new TypeError('backgroundColor must be a string');
  if (typeof readBytes !== 'boolean') throw new TypeError('readBytes must be a boolean');
  if (!STRATEGIES.includes(strategy)) {
    throw new TypeError('strategy must be "auto", "native", or "canvas"');
  }
  if (onProgress !== undefined && typeof onProgress !== 'function') {
    throw new TypeError('onProgress must be a function');
  }
  if (signal !== undefined && (!isObject(signal) || typeof signal.aborted !== 'boolean')) {
    throw new TypeError('signal must expose a boolean aborted property');
  }
  if (name !== undefined && (typeof name !== 'string' || name.length === 0)) {
    throw new TypeError('name must be a non-empty string');
  }

  return {
    preset,
    quality,
    mime,
    maxWidth: resolvedMaxWidth === undefined ? undefined : Math.floor(resolvedMaxWidth),
    maxHeight: resolvedMaxHeight === undefined ? undefined : Math.floor(resolvedMaxHeight),
    minFileSizeKB,
    maxPixels: Math.floor(maxPixels),
    maxCanvasDimension: Math.floor(maxCanvasDimension),
    preserveLongImage,
    targetFileSizeKB,
    minQuality,
    maxIterations: Math.max(1, Math.floor(maxIterations)),
    concurrency: Math.max(1, Math.floor(concurrency)),
    keepOriginalIfLarger,
    strictMime,
    backgroundColor,
    strategy,
    readBytes,
    onProgress,
    signal,
    name
  };
}

export function requiresCompression(sizeBytes: number, options: NormalizedMiniOptions): boolean {
  const sizeKB = sizeBytes / 1024;
  return (
    sizeKB >= options.minFileSizeKB || (options.targetFileSizeKB !== undefined && sizeKB > options.targetFileSizeKB)
  );
}
