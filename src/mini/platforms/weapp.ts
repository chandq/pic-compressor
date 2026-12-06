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

type WeappApi = Record<string, unknown>;

export interface WeappPlatformOptions {
  /** 页面内隐藏的 canvas type="2d" 节点，用于 PNG/格式转换或连续质量。 */
  getCanvas?: () => Promise<MiniCanvas>;
  /** 自定义组件实例，部分基础库导出 canvas 时需要作为 wx.canvasToTempFilePath 的第二个参数。 */
  component?: unknown;
}

function getWeapp(): WeappApi {
  const api = (globalThis as { wx?: WeappApi }).wx;
  if (!api) throw new Error('wx API is not available');
  return api;
}

function callWeapp<T>(name: string, options: Record<string, unknown>, component?: unknown): Promise<T> {
  const api = getWeapp();
  const method = api[name];
  if (typeof method !== 'function') {
    return Promise.reject(new Error(`wx.${name} is not available`));
  }
  return new Promise<T>((resolve, reject) => {
    const payload = {
      ...options,
      success: resolve,
      fail: (error: unknown) => reject(toPlatformError(error))
    };
    if (component === undefined) {
      (method as (options: Record<string, unknown>) => void).call(api, payload);
    } else {
      (method as (options: Record<string, unknown>, context: unknown) => void).call(api, payload, component);
    }
  });
}

function getFileSystemManager(): WeappApi {
  const api = getWeapp();
  const getter = api.getFileSystemManager;
  if (typeof getter !== 'function') throw new Error('wx.getFileSystemManager is not available');
  return (getter as () => WeappApi).call(api);
}

function callFileSystem<T>(name: string, options: Record<string, unknown>): Promise<T> {
  const fs = getFileSystemManager();
  const method = fs[name];
  if (typeof method !== 'function') {
    return Promise.reject(new Error(`wx.getFileSystemManager().${name} is not available`));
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

function compareVersion(left: string, right: string): number {
  const leftParts = left.split('.').map(Number);
  const rightParts = right.split('.').map(Number);
  const length = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function createWeappPlatform(options: WeappPlatformOptions = {}): IMiniPlatform {
  const api = getWeapp();
  if (typeof api.getImageInfo !== 'function') {
    throw new Error('wx.getImageInfo is not available');
  }

  const getCanvas = options.getCanvas;
  const component = options.component;
  const hasNative = typeof api.compressImage === 'function';
  // 微信 PC 端/开发者工具不支持 compressedWidth/Height；移动端从 2.26.0 开始支持。
  let systemInfo: { platform?: string; SDKVersion?: string } | undefined;
  try {
    systemInfo =
      typeof api.getSystemInfoSync === 'function'
        ? (api.getSystemInfoSync as () => { platform?: string; SDKVersion?: string })()
        : undefined;
  } catch {
    systemInfo = undefined;
  }
  const systemPlatform = systemInfo?.platform;
  const isDesktop = systemPlatform === 'devtools' || systemPlatform === 'windows' || systemPlatform === 'mac';
  const supportsDimensionVersion = !systemInfo?.SDKVersion || compareVersion(systemInfo.SDKVersion, '2.26.0') >= 0;
  const nativeDimensions = !isDesktop && supportsDimensionVersion;

  const getFileSize = async (path: string): Promise<number> => {
    try {
      const result = await callFileSystem<unknown>('stat', { path });
      const size = readSize(result);
      if (size !== undefined) return size;
    } catch {
      // Fall through to the legacy API for very old base libraries.
    }
    try {
      const result = await callWeapp<unknown>('getFileInfo', { filePath: path });
      const size = readSize(result);
      if (size !== undefined) return size;
    } catch {
      // Report a stable error below.
    }
    throw new Error(`Unable to read file size: ${path}`);
  };

  return {
    name: 'weapp',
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
      const result = await callWeapp<{ width: number; height: number; type?: string; orientation?: string }>(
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
          const result = await callWeapp<{ tempFilePath: string }>(
            'canvasToTempFilePath',
            {
              canvas,
              x: 0,
              y: 0,
              width: request.width,
              height: request.height,
              destWidth: request.width,
              destHeight: request.height,
              fileType: mimeToCanvasFileType(request.mime),
              ...(request.mime === 'image/jpeg' ? { quality: request.quality } : {})
            },
            component
          );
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

      if (!hasNative) throw new Error('wx.compressImage is not available');
      let usedDimensions = nativeDimensions;
      let result: { tempFilePath: string };
      if (nativeDimensions) {
        try {
          result = await callWeapp<{ tempFilePath: string }>('compressImage', {
            src: request.sourcePath,
            quality: Math.round(request.quality * 100),
            compressedWidth: request.width,
            compressedHeight: request.height
          });
        } catch {
          usedDimensions = false;
          result = await callWeapp<{ tempFilePath: string }>('compressImage', {
            src: request.sourcePath,
            quality: Math.round(request.quality * 100)
          });
        }
      } else {
        result = await callWeapp<{ tempFilePath: string }>('compressImage', {
          src: request.sourcePath,
          quality: Math.round(request.quality * 100)
        });
      }
      const size = await getFileSize(result.tempFilePath);
      return {
        path: result.tempFilePath,
        size,
        width: usedDimensions ? request.width : request.sourceWidth,
        height: usedDimensions ? request.height : request.sourceHeight,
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
      throw new Error('wx FileSystemManager.readFile returned unexpected data');
    }
  };
}
