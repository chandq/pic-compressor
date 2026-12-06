import type { ImageType } from '../../core/types';
import { normalizePlatformMime } from '../../core/validation';
import type { IMiniEncodedImage, IMiniEncodeRequest, IMiniPlatform } from '../types';
import {
  drawOrientedImage,
  loadCanvasImage,
  mimeToCanvasFileType,
  resetCanvas,
  toPlatformError,
  waitForCanvasFrame,
  type MiniCanvas
} from './shared';

type AlipayApi = Record<string, unknown>;

export interface AlipayPlatformOptions {
  /** 页面内隐藏的 canvas type="2d" 节点；未提供时尝试 my.createOffscreenCanvas。 */
  getCanvas?: () => Promise<MiniCanvas>;
}

function getAlipay(): AlipayApi {
  const api = (globalThis as { my?: AlipayApi }).my;
  if (!api) throw new Error('my API is not available');
  return api;
}

function callAlipay<T>(name: string, options: Record<string, unknown>): Promise<T> {
  const api = getAlipay();
  const method = api[name];
  if (typeof method !== 'function') {
    return Promise.reject(new Error(`my.${name} is not available`));
  }
  return new Promise<T>((resolve, reject) => {
    (method as (options: Record<string, unknown>) => void).call(api, {
      ...options,
      success: resolve,
      fail: (error: unknown) => reject(toPlatformError(error))
    });
  });
}

function getFileSystemManager(): AlipayApi {
  const api = getAlipay();
  const getter = api.getFileSystemManager;
  if (typeof getter !== 'function') throw new Error('my.getFileSystemManager is not available');
  return (getter as () => AlipayApi).call(api);
}

function callFileSystem<T>(name: string, options: Record<string, unknown>): Promise<T> {
  const fs = getFileSystemManager();
  const method = fs[name];
  if (typeof method !== 'function') {
    return Promise.reject(new Error(`my.getFileSystemManager().${name} is not available`));
  }
  return new Promise<T>((resolve, reject) => {
    (method as (options: Record<string, unknown>) => void).call(fs, {
      ...options,
      success: resolve,
      fail: (error: unknown) => reject(toPlatformError(error))
    });
  });
}

function normalizeType(type: string | undefined, fallback: ImageType): ImageType {
  return normalizePlatformMime(type) ?? fallback;
}

function readSize(result: unknown): number | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const value = result as { size?: unknown; stats?: { size?: unknown } };
  if (typeof value.size === 'number') return value.size;
  if (value.stats && typeof value.stats.size === 'number') return value.stats.size;
  return undefined;
}

function toCompressLevel(quality: number): number {
  if (quality >= 0.8) return 2;
  if (quality >= 0.6) return 1;
  return 0;
}

export function createAlipayPlatform(options: AlipayPlatformOptions = {}): IMiniPlatform {
  const api = getAlipay();
  if (typeof api.getImageInfo !== 'function') {
    throw new Error('my.getImageInfo is not available');
  }

  const offscreenFactory = api.createOffscreenCanvas;
  const getCanvas =
    options.getCanvas ??
    (typeof offscreenFactory === 'function'
      ? () =>
          Promise.resolve(
            (offscreenFactory as (options: Record<string, unknown>) => MiniCanvas).call(api, {
              type: '2d',
              width: 1,
              height: 1
            })
          )
      : undefined);

  const hasNative = typeof api.compressImage === 'function';
  const getFileSize = async (path: string): Promise<number> => {
    const result = await callFileSystem<unknown>('getFileInfo', { filePath: path });
    const size = readSize(result);
    if (size === undefined) throw new Error(`Unable to read file size: ${path}`);
    return size;
  };

  return {
    name: 'alipay',
    capabilities: {
      nativeCompress: hasNative,
      nativeQuality: hasNative ? 'levels' : false,
      nativeQualityLevels: [0.9, 0.7, 0.4],
      nativeDimensions: true,
      canvas: typeof getCanvas === 'function',
      formats: getCanvas ? ['image/jpeg', 'image/png'] : ['image/jpeg'],
      maxCanvasDimension: 4096,
      maxConcurrency: 1
    },
    async getImageInfo(path) {
      const result = await callAlipay<{ width: number; height: number; type?: string; orientation?: string }>(
        'getImageInfo',
        { src: path }
      );
      return {
        width: result.width,
        height: result.height,
        mime: normalizeType(result.type, 'image/jpeg'),
        ...(result.orientation ? { orientation: result.orientation } : {})
      };
    },
    getFileSize,
    async encode(request: IMiniEncodeRequest): Promise<IMiniEncodedImage> {
      if (request.strategy === 'canvas') {
        if (!getCanvas) throw new Error('Canvas encoding requires a canvas provider');
        const canvas = await getCanvas();
        try {
          canvas.width = request.width;
          canvas.height = request.height;
          const context = canvas.getContext('2d');
          if (!context) throw new Error('Failed to create canvas 2D context');
          const image = await loadCanvasImage(canvas, request.sourcePath);
          drawOrientedImage(
            context,
            image,
            request.orientation,
            request.width,
            request.height,
            request.mime === 'image/jpeg' ? (request.backgroundColor ?? '#fff') : 'transparent'
          );
          await waitForCanvasFrame(canvas);
          const result = await callAlipay<{ apFilePath?: string; tempFilePath?: string }>('canvasToTempFilePath', {
            canvas,
            x: 0,
            y: 0,
            width: request.width,
            height: request.height,
            destWidth: request.width,
            destHeight: request.height,
            fileType: mimeToCanvasFileType(request.mime),
            ...(request.mime === 'image/jpeg' ? { quality: request.quality } : {})
          });
          const outputPath = result.apFilePath ?? result.tempFilePath;
          if (!outputPath) throw new Error('my.canvasToTempFilePath did not return a file path');
          const size = await getFileSize(outputPath);
          return {
            path: outputPath,
            size,
            width: request.width,
            height: request.height,
            mime: request.mime
          };
        } finally {
          resetCanvas(canvas);
        }
      }

      if (!hasNative) throw new Error('my.compressImage is not available');
      const result = await callAlipay<{ apFilePaths: string[] }>('compressImage', {
        apFilePaths: [request.sourcePath],
        compressLevel: toCompressLevel(request.quality),
        compressedWidth: request.width,
        compressedHeight: request.height
      });
      const outputPath = result.apFilePaths?.[0];
      if (!outputPath) throw new Error('my.compressImage did not return a file path');
      const size = await getFileSize(outputPath);
      return {
        path: outputPath,
        size,
        width: request.width,
        height: request.height,
        mime: 'image/jpeg'
      };
    },
    async removeFile(path) {
      try {
        await callFileSystem('unlink', { filePath: path });
      } catch {
        // Temporary files are best-effort cleanup.
      }
    },
    async saveFile(path) {
      const result = await callAlipay<{ savedFilePath: string }>('saveFile', { tempFilePath: path });
      return result.savedFilePath;
    },
    async readFile(path) {
      const result = await callFileSystem<{ data: ArrayBuffer | Uint8Array }>('readFile', { filePath: path });
      const data = result.data;
      if (data instanceof Uint8Array) return data;
      if (data instanceof ArrayBuffer) return new Uint8Array(data);
      throw new Error('my FileSystemManager.readFile returned unexpected data');
    }
  };
}
