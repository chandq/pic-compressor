import type { ImageCompressionPreset, ImageType, CompressionPresetOptions } from './types';

export const IMAGE_TYPES: ImageType[] = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];

export const DEFAULT_MAX_EDGE = 2560;
export const DEFAULT_MAX_PIXELS = 8 * 1024 * 1024;
export const LONG_IMAGE_RATIO = 3;
export const DEFAULT_MAX_CANVAS_DIMENSION = 8192;
export const DEFAULT_MAX_ITERATIONS = 8;

/** Scenario presets shared by the browser and mini-program pipelines. */
export const IMAGE_COMPRESSION_PRESETS: Readonly<Record<ImageCompressionPreset, Readonly<CompressionPresetOptions>>> = {
  balanced: {
    quality: 0.82,
    minQuality: 0.6,
    maxWidth: 1920,
    maxHeight: 1920,
    maxPixels: 6 * 1024 * 1024,
    targetFileSizeKB: 500,
    preserveLongImage: true
  },
  social: {
    quality: 0.82,
    minQuality: 0.62,
    maxWidth: 1280,
    maxHeight: 1280,
    maxPixels: 4 * 1024 * 1024,
    targetFileSizeKB: 300,
    preserveLongImage: true
  },
  'high-quality': {
    quality: 0.88,
    minQuality: 0.72,
    maxWidth: 2560,
    maxHeight: 2560,
    maxPixels: DEFAULT_MAX_PIXELS,
    targetFileSizeKB: 1024,
    preserveLongImage: true
  },
  thumbnail: {
    quality: 0.78,
    minQuality: 0.58,
    maxWidth: 400,
    maxHeight: 400,
    maxPixels: 400 * 400,
    targetFileSizeKB: 30
  },
  'long-image': {
    quality: 0.82,
    minQuality: 0.65,
    maxWidth: 1080,
    maxHeight: DEFAULT_MAX_CANVAS_DIMENSION,
    maxPixels: 12 * 1024 * 1024,
    preserveLongImage: true
  }
};
