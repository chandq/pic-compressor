export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif';

export type ImageCompressionPreset = 'balanced' | 'social' | 'high-quality' | 'thumbnail' | 'long-image';

export interface CompressionPresetOptions {
  quality: number;
  minQuality: number;
  maxWidth?: number;
  maxHeight?: number;
  maxPixels: number;
  targetFileSizeKB?: number;
  preserveLongImage?: boolean;
}
