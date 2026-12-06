import {
  compressImage,
  createCompressor,
  createWeappPlatform,
  type IMiniCompressOptions,
  type IMiniCompressResult,
  type IMiniImageInput
} from '../../../src/mini/index';

const input: IMiniImageInput = { path: 'wxfile://tmp/photo.jpg', size: 1024 };
const options: IMiniCompressOptions = { preset: 'balanced' };

export const single: Promise<IMiniCompressResult> = compressImage(input, { preset: 'balanced' });
export const batch: Promise<IMiniCompressResult[]> = compressImage([input], { targetFileSizeKB: null });
export const compressor = createCompressor(createWeappPlatform());
export const configured = compressor.compressImage(input, options);
