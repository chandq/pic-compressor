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

type DouyinApi = Record<string, unknown>;

export interface DouyinPlatformOptions {
  /** 页面内隐藏的 canvas type="2d" 节点；未提供时尝试 tt.createOffscreenCanvas。 */
  getCanvas?: () => Promise<MiniCanvas>;
}

function getDouyin(): DouyinApi {
  const api = (globalThis as { tt?: DouyinApi }).tt;
  if (!api) throw new Error('tt API is not available');
  return api;
}

function callDouyin<T>(name: string, options: Record<string, unknown>): Promise<T> {
  const api = getDouyin();
  const method = api[name];
  if (typeof method !== 'function') {
    return Promise.reject(new Error(`tt.${name} is not available`));
  }
  return new Promise<T>((resolve, reject) => {
    (method as (options: Record<string, unknown>) => void).call(api, {
      ...options,
      success: resolve,
      fail: (error: unknown) => reject(toPlatformError(error))
    });
  });
}

function getFileSystemManager(): DouyinApi | undefined {
  const api = getDouyin();
  const getter = api.getFileSystemManager;
  if (typeof getter !== 'function') return undefined;
  return (getter as () => DouyinApi).call(api);
}

function callFileSystem<T>(name: string, options: Record<string, unknown>): Promise<T> {
  const fs = getFileSystemManager();
  if (!fs || typeof fs[name] !== 'function') {
    return Promise.reject(new Error(`tt.getFileSystemManager().${name} is not available`));
  }
  return new Promise<T>((resolve, reject) => {
    (fs[name] as (options: Record<string, unknown>) => void).call(fs, {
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

export function createDouyinPlatform(options: DouyinPlatformOptions = {}): IMiniPlatform {
  const api = getDouyin();
  if (typeof api.getImageInfo !== 'function') {
    throw new Error('tt.getImageInfo is not available');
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
  const nativeDimensions = (() => {
    if (typeof api.canIUse !== 'function') return false;
    try {
      return Boolean((api.canIUse as (name: string) => boolean).call(api, 'compressImage.object.compressedWidth'));
    } catch {
      return false;
    }
  })();

  const getFileSize = async (path: string): Promise<number> => {
    try {
      const result = await callFileSystem<unknown>('stat', { path });
      const size = readSize(result);
      if (size !== undefined) return size;
    } catch {
      // Fall through to the legacy API.
    }
    try {
      const result = await callDouyin<unknown>('getFileInfo', { filePath: path });
      const size = readSize(result);
      if (size !== undefined) return size;
    } catch {
      // Report a stable error below.
    }
    throw new Error(`Unable to read file size: ${path}`);
  };

  return {
    name: 'douyin',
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
      const result = await callDouyin<{ width: number; height: number; type?: string; orientation?: string }>(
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
          const result = await callDouyin<{ tempFilePath: string }>('canvasToTempFilePath', {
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

      if (!hasNative) throw new Error('tt.compressImage is not available');
      const result = await callDouyin<{ tempFilePath: string }>('compressImage', {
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
      try {
        await callFileSystem('unlink', { filePath: path });
      } catch {
        // Temporary files are best-effort cleanup.
      }
    },
    async saveFile(path) {
      const result = await callFileSystem<{ savedFilePath: string }>('saveFile', { tempFilePath: path });
      return result.savedFilePath;
    },
    async readFile(path) {
      const result = await callFileSystem<{ data: ArrayBuffer | Uint8Array }>('readFile', { filePath: path });
      const data = result.data;
      if (data instanceof Uint8Array) return data;
      if (data instanceof ArrayBuffer) return new Uint8Array(data);
      throw new Error('tt FileSystemManager.readFile returned unexpected data');
    }
  };
}
