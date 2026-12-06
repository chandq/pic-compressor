import { isObject } from '../core/validation';
import { createCompressor } from './compressor';
import { createAlipayPlatform } from './platforms/alipay';
import { createDouyinPlatform } from './platforms/douyin';
import { createUniappPlatform } from './platforms/uniapp';
import { hasBrowserDocument } from './platforms/shared';
import { createWeappPlatform } from './platforms/weapp';
import type { IMiniCompressOptions, IMiniCompressResult, IMiniImageInput, IMiniPlatform } from './types';

export type {
  IMiniAbortSignal,
  IMiniCompressOptions,
  IMiniCompressResult,
  IMiniCompressor,
  IMiniEncodedImage,
  IMiniEncodeRequest,
  IMiniImageInput,
  IMiniPlatform,
  IMiniPlatformCapabilities,
  MiniEncodeStrategy,
  MiniStrategy
} from './types';
export type { AlipayPlatformOptions } from './platforms/alipay';
export type { DouyinPlatformOptions } from './platforms/douyin';
export type { UniappPlatformOptions } from './platforms/uniapp';
export type { WeappPlatformOptions } from './platforms/weapp';
export type { MiniCanvas, MiniCanvasContext, MiniCanvasImage } from './platforms/shared';
export { createCompressor };
export { createAlipayPlatform, createDouyinPlatform, createUniappPlatform, createWeappPlatform };

function getGlobal(name: string): unknown {
  return (globalThis as Record<string, unknown>)[name];
}

function hasMethod(value: unknown, method: string): boolean {
  return isObject(value) && typeof value[method] === 'function';
}

function isPlatformApi(value: unknown): boolean {
  if (!hasMethod(value, 'getImageInfo')) return false;
  if (!hasBrowserDocument()) return true;
  // Avoid mistaking a browser WeChat JS-SDK `wx` object for a mini-program runtime.
  return hasMethod(value, 'getFileSystemManager');
}

export function detectPlatform(): IMiniPlatform | undefined {
  const wx = getGlobal('wx');
  if (isPlatformApi(wx)) return createWeappPlatform();

  const my = getGlobal('my');
  if (isPlatformApi(my)) return createAlipayPlatform();

  const tt = getGlobal('tt');
  if (isPlatformApi(tt)) return createDouyinPlatform();

  const uni = getGlobal('uni');
  if (isPlatformApi(uni)) {
    if (hasBrowserDocument()) {
      throw new Error('uni-app H5 should use the browser entry "pic-compressor" instead of "pic-compressor/mini"');
    }
    return createUniappPlatform();
  }

  if (hasBrowserDocument()) {
    throw new Error('pic-compressor/mini is for mini-programs; use the browser entry "pic-compressor" for H5');
  }
  return undefined;
}

export function compressImage(
  input: IMiniImageInput,
  options?: IMiniCompressOptions,
  platform?: IMiniPlatform
): Promise<IMiniCompressResult>;
export function compressImage(
  inputs: IMiniImageInput[],
  options?: IMiniCompressOptions,
  platform?: IMiniPlatform
): Promise<IMiniCompressResult[]>;
export function compressImage(
  input: IMiniImageInput | IMiniImageInput[],
  options: IMiniCompressOptions = {},
  platform?: IMiniPlatform
): Promise<IMiniCompressResult | IMiniCompressResult[]> {
  const resolved = platform ?? detectPlatform();
  if (!resolved) {
    throw new Error(
      'No supported mini-program image API detected; pass a platform adapter or use "pic-compressor" in H5'
    );
  }
  const compressor = createCompressor(resolved);
  return compressor.compressImage(input as IMiniImageInput, options) as Promise<
    IMiniCompressResult | IMiniCompressResult[]
  >;
}
