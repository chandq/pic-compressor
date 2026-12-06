// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAlipayPlatform,
  createCompressor,
  createDouyinPlatform,
  createUniappPlatform,
  createWeappPlatform
} from '../src/mini';

function success<T>(value: T) {
  return vi.fn((options: Record<string, unknown>) => {
    (options.success as (result: T) => void)(value);
  });
}

function fail(error: Error) {
  return vi.fn((options: Record<string, unknown>) => {
    (options.fail as (value: Error) => void)(error);
  });
}

function createFakeCanvas() {
  const context = {
    drawImage: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    fillStyle: ''
  };
  const images: Array<{
    src: string;
    width: number;
    height: number;
    onload?: () => void;
    onerror?: (error: unknown) => void;
  }> = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    createImage: vi.fn(() => {
      const image: {
        src: string;
        _src?: string;
        width: number;
        height: number;
        onload?: () => void;
        onerror?: (error: unknown) => void;
      } = { src: '', width: 800, height: 600 };
      Object.defineProperty(image, 'src', {
        set(value: string) {
          image._src = value;
          queueMicrotask(() => image.onload?.());
        },
        get() {
          return image._src ?? '';
        }
      });
      images.push(image);
      return image;
    }),
    requestAnimationFrame: vi.fn((callback: () => void) => {
      callback();
      return 1;
    })
  };
  return { canvas, context, images };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('weapp platform', () => {
  it('maps native compression options and reads the temp file size', async () => {
    const fs = {
      stat: success({ stats: { size: 12345 } }),
      unlink: success({}),
      readFile: success({ data: new Uint8Array([1, 2, 3]) })
    };
    const wx = {
      getImageInfo: success({ width: 4000, height: 3000, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      getFileSystemManager: () => fs,
      canIUse: vi.fn(() => true)
    };
    vi.stubGlobal('wx', wx);

    const platform = createWeappPlatform();
    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 1920,
      height: 1440,
      quality: 0.82,
      mime: 'image/jpeg',
      strategy: 'native'
    });

    expect(wx.compressImage).toHaveBeenCalledWith(
      expect.objectContaining({
        src: 'tmp/source.jpg',
        quality: 82,
        compressedWidth: 1920,
        compressedHeight: 1440
      })
    );
    expect(result).toMatchObject({ path: 'tmp/native.jpg', size: 12345, mime: 'image/jpeg' });
    expect(await platform.getFileSize('tmp/native.jpg')).toBe(12345);
    expect(Array.from((await platform.readFile?.('tmp/native.jpg')) ?? [])).toEqual([1, 2, 3]);
  });

  it('uses canvas on devtools when a target size is set', async () => {
    const fs = {
      stat: vi.fn((options: Record<string, unknown>) => {
        const path = options.path as string;
        (options.success as (result: unknown) => void)({
          stats: { size: path === 'tmp/canvas.jpg' ? 150 * 1024 : 500 * 1024 }
        });
      }),
      unlink: success({})
    };
    const wx = {
      getSystemInfoSync: () => ({ platform: 'devtools', SDKVersion: '3.18.2' }),
      getImageInfo: vi.fn((options: Record<string, unknown>) => {
        const path = options.src as string;
        (options.success as (result: unknown) => void)(
          path === 'tmp/canvas.jpg'
            ? { width: 1920, height: 1440, type: 'jpeg' }
            : { width: 4000, height: 3000, type: 'jpeg' }
        );
      }),
      compressImage: vi.fn(),
      canvasToTempFilePath: success({ tempFilePath: 'tmp/canvas.jpg' }),
      getFileSystemManager: () => fs
    };
    vi.stubGlobal('wx', wx);
    const { canvas } = createFakeCanvas();

    const platform = createWeappPlatform({ getCanvas: async () => canvas, component: {} });
    const compressor = createCompressor(platform);
    const result = await compressor.compressImage(
      { path: 'tmp/source.jpg', size: 500 * 1024 },
      { targetFileSizeKB: 200 }
    );

    expect(wx.compressImage).not.toHaveBeenCalled();
    expect(wx.canvasToTempFilePath).toHaveBeenCalled();
    expect(result.size).toBe(150 * 1024);
    expect(result.afterKB).toBe(150);
  });

  it('encodes through the host canvas and resets its backing store', async () => {
    const fs = {
      stat: success({ stats: { size: 4321 } }),
      unlink: success({})
    };
    const wx = {
      getImageInfo: success({ width: 4000, height: 3000, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      canvasToTempFilePath: success({ tempFilePath: 'tmp/canvas.jpg' }),
      getFileSystemManager: () => fs
    };
    vi.stubGlobal('wx', wx);
    const { canvas, context } = createFakeCanvas();

    const platform = createWeappPlatform({ getCanvas: async () => canvas });
    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 800,
      height: 600,
      quality: 0.8,
      mime: 'image/jpeg',
      strategy: 'canvas',
      orientation: 'up'
    });

    expect(context.drawImage).toHaveBeenCalled();
    expect(wx.canvasToTempFilePath).toHaveBeenCalledWith(
      expect.objectContaining({ canvas, fileType: 'jpg', quality: 0.8 })
    );
    expect(result).toMatchObject({ path: 'tmp/canvas.jpg', size: 4321, mime: 'image/jpeg' });
    expect(canvas.width).toBe(1);
    expect(canvas.height).toBe(1);
  });

  it('falls back to getFileInfo when stat is unavailable', async () => {
    const wx = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      getFileInfo: success({ size: 999 }),
      getFileSystemManager: () => ({})
    };
    vi.stubGlobal('wx', wx);

    const platform = createWeappPlatform();
    expect(await platform.getFileSize('tmp/native.jpg')).toBe(999);
  });
});

describe('alipay platform', () => {
  it('maps quality to compressLevel and uses compressed dimensions', async () => {
    const fs = {
      getFileInfo: success({ size: 2222 }),
      unlink: success({})
    };
    const my = {
      getImageInfo: success({ width: 4000, height: 3000, type: 'jpeg' }),
      compressImage: success({ apFilePaths: ['tmp/my.jpg'] }),
      getFileSystemManager: () => fs
    };
    vi.stubGlobal('my', my);
    const platform = createAlipayPlatform();

    const high = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 1920,
      height: 1440,
      quality: 0.9,
      mime: 'image/jpeg',
      strategy: 'native'
    });
    expect(my.compressImage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        apFilePaths: ['tmp/source.jpg'],
        compressLevel: 2,
        compressedWidth: 1920,
        compressedHeight: 1440
      })
    );
    expect(high.path).toBe('tmp/my.jpg');

    await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 1920,
      height: 1440,
      quality: 0.7,
      mime: 'image/jpeg',
      strategy: 'native'
    });
    expect(my.compressImage).toHaveBeenLastCalledWith(expect.objectContaining({ compressLevel: 1 }));

    await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 1920,
      height: 1440,
      quality: 0.4,
      mime: 'image/jpeg',
      strategy: 'native'
    });
    expect(my.compressImage).toHaveBeenLastCalledWith(expect.objectContaining({ compressLevel: 0 }));
  });
});

describe('douyin platform', () => {
  it('maps native quality and omits dimensions when canIUse reports no support', async () => {
    const fs = {
      stat: success({ stats: { size: 3333 } }),
      unlink: success({})
    };
    const tt = {
      getImageInfo: success({ width: 4000, height: 3000, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/tt.jpg' }),
      getFileSystemManager: () => fs,
      canIUse: vi.fn(() => false)
    };
    vi.stubGlobal('tt', tt);
    const platform = createDouyinPlatform();
    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 1920,
      height: 1440,
      quality: 0.75,
      mime: 'image/jpeg',
      strategy: 'native'
    });

    expect(tt.compressImage).toHaveBeenCalledWith(expect.objectContaining({ src: 'tmp/source.jpg', quality: 75 }));
    expect(tt.compressImage.mock.calls[0]?.[0]).not.toHaveProperty('compressedWidth');
    expect(result.width).toBe(4000);
    expect(result.height).toBe(3000);
  });
});

describe('uniapp platform', () => {
  it('uses uni.compressImage and uni.getFileInfo on App', async () => {
    const uni = {
      getImageInfo: success({ width: 4000, height: 3000, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/uni.jpg' }),
      getFileInfo: success({ size: 4444 }),
      getSystemInfoSync: () => ({ uniPlatform: 'app' })
    };
    vi.stubGlobal('uni', uni);
    const platform = createUniappPlatform();
    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 1920,
      height: 1440,
      quality: 0.82,
      mime: 'image/jpeg',
      strategy: 'native'
    });

    expect(uni.compressImage).toHaveBeenCalledWith(
      expect.objectContaining({
        src: 'tmp/source.jpg',
        quality: 82,
        compressedWidth: 1920,
        compressedHeight: 1440
      })
    );
    expect(result).toMatchObject({ path: 'tmp/uni.jpg', size: 4444 });
  });

  it('rejects H5 usage', () => {
    vi.stubGlobal('uni', { getImageInfo: vi.fn() });
    vi.stubGlobal('document', {});
    expect(() => createUniappPlatform()).toThrow(/browser entry/);
  });

  it('reports compressImage failures', async () => {
    const uni = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: fail(new Error('compress failed')),
      getFileInfo: success({ size: 1 }),
      getSystemInfoSync: () => ({ uniPlatform: 'app' })
    };
    vi.stubGlobal('uni', uni);
    const platform = createUniappPlatform();

    await expect(
      platform.encode({
        sourcePath: 'tmp/source.jpg',
        sourceWidth: 800,
        sourceHeight: 600,
        width: 800,
        height: 600,
        quality: 0.8,
        mime: 'image/jpeg',
        strategy: 'native'
      })
    ).rejects.toThrow('compress failed');
  });
});
