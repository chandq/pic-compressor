import type { ImageType } from '../../core/types';
import { normalizePlatformMime } from '../../core/validation';
import type { IMiniEncodedImage, IMiniEncodeRequest, IMiniPlatform } from '../types';
import {
  drawOrientedImage,
  hasBrowserDocument,
  loadCanvasImage,
  mimeToCanvasFileType,
  resetCanvas,
  toPlatformError,
  waitForCanvasFrame,
  type MiniCanvas
} from './shared';

type UniApi = Record<string, unknown>;

export interface UniappPlatformOptions {
  /** 页面内隐藏的 canvas type="2d" 节点，用于 PNG/格式转换或连续质量。 */
  getCanvas?: () => Promise<MiniCanvas>;
  /** uni.canvasToTempFilePath 必填的 canvas 标识（支付宝为 id，其他平台为 canvas-id）。 */
  canvasId?: string;
}

function getUni(): UniApi {
  const api = (globalThis as { uni?: UniApi }).uni;
  if (!api) throw new Error('uni API is not available');
  return api;
}

function callUni<T>(name: string, options: Record<string, unknown>): Promise<T> {
  const api = getUni();
  const method = api[name];
  if (typeof method !== 'function') {
    return Promise.reject(new Error(`uni.${name} is not available`));
  }
  return new Promise<T>((resolve, reject) => {
    (method as (options: Record<string, unknown>) => void).call(api, {
      ...options,
      success: resolve,
      fail: (error: unknown) => reject(toPlatformError(error))
    });
  });
}

function getFileSystemManager(): UniApi | undefined {
  const api = getUni();
  const getter = api.getFileSystemManager;
  if (typeof getter !== 'function') return undefined;
  return (getter as () => UniApi).call(api);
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

export function createUniappPlatform(options: UniappPlatformOptions = {}): IMiniPlatform {
  if (hasBrowserDocument()) {
    throw new Error('uni-app H5 should use the browser entry "pic-compressor" instead of "pic-compressor/mini"');
  }

  const api = getUni();
  if (typeof api.getImageInfo !== 'function') {
    throw new Error('uni.getImageInfo is not available');
  }

  const getCanvas = options.getCanvas;
  const canvasId = options.canvasId;
  const hasNative = typeof api.compressImage === 'function';
  const platformName = (() => {
    try {
      const getter = api.getSystemInfoSync;
      if (typeof getter !== 'function') return '';
      const info = (getter as () => { uniPlatform?: string }).call(api);
      return info?.uniPlatform ?? '';
    } catch {
      return '';
    }
  })();
  const nativeDimensions = platformName === 'mp-weixin' || platformName === 'app' || platformName === '';
  const fs = getFileSystemManager();

  const getFileSize = async (path: string): Promise<number> => {
    const result = await callUni<unknown>('getFileInfo', { filePath: path });
    const size = readSize(result);
    if (size !== undefined) return size;
    throw new Error(`Unable to read file size: ${path}`);
  };

  return {
    name: 'uniapp',
    capabilities: {
      nativeCompress: hasNative,
      nativeQuality: hasNative ? 'continuous' : false,
      nativeDimensions,
      canvas: typeof getCanvas === 'function',
      formats: getCanvas ? ['image/jpeg', 'image/png'] : ['image/jpeg'],
      maxCanvasDimension: 4096,
      maxConcurrency: 1
    },
    async getImageInfo(path) {
      const result = await callUni<{ width: number; height: number; type?: string; orientation?: string }>(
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
        if (!getCanvas) throw new Error('Canvas encoding requires a getCanvas provider');
        if (!canvasId) throw new Error('uni.canvasToTempFilePath requires a canvasId option');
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
          const result = await callUni<{ tempFilePath: string }>('canvasToTempFilePath', {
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
          const size = await getFileSize(result.tempFilePath);
          return {
            path: result.tempFilePath,
            size,
            width: request.width,
            height: request.height,
            mime: request.mime
          };
        } finally {
          resetCanvas(canvas);
        }
      }

      if (!hasNative) throw new Error('uni.compressImage is not available');
      const result = await callUni<{ tempFilePath: string }>('compressImage', {
        src: request.sourcePath,
        quality: Math.round(request.quality * 100),
        ...(nativeDimensions ? { compressedWidth: request.width, compressedHeight: request.height } : {})
      });
      const size = await getFileSize(result.tempFilePath);
      return {
        path: result.tempFilePath,
        size,
        width: nativeDimensions ? request.width : request.sourceWidth,
        height: nativeDimensions ? request.height : request.sourceHeight,
        mime: 'image/jpeg'
      };
    },
    async removeFile(path) {
      if (!fs || typeof fs.unlink !== 'function') return;
      await new Promise<void>((resolve) => {
        (fs.unlink as (options: Record<string, unknown>) => void)({
          filePath: path,
          success: () => resolve(),
          fail: () => resolve()
        });
      });
    },
    async saveFile(path) {
      const result = await callUni<{ savedFilePath: string }>('saveFile', { tempFilePath: path });
      return result.savedFilePath;
    },
    async readFile(path) {
      if (!fs || typeof fs.readFile !== 'function') {
        throw new Error('readBytes is not supported on this uni-app platform');
      }
      const result = await new Promise<{ data: ArrayBuffer | Uint8Array }>((resolve, reject) => {
        (fs.readFile as (options: Record<string, unknown>) => void)({
          filePath: path,
          success: (value: { data: ArrayBuffer | Uint8Array }) => resolve(value),
          fail: reject
        });
      });
      if (result.data instanceof Uint8Array) return result.data;
      if (result.data instanceof ArrayBuffer) return new Uint8Array(result.data);
      throw new Error('uni FileSystemManager.readFile returned unexpected data');
    }
  };
}
