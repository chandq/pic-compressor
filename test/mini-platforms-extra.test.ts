// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAlipayPlatform, createDouyinPlatform, createUniappPlatform, createWeappPlatform } from '../src/mini';
import {
  drawOrientedImage,
  loadCanvasImage,
  normalizeCanvasMime,
  resetCanvas,
  waitForCanvasFrame,
  type MiniCanvas
} from '../src/mini/platforms/shared';

function success<T>(value: T) {
  return vi.fn((options: Record<string, unknown>) => {
    (options.success as (result: T) => void)(value);
  });
}

function failure(error: Error = new Error('failed')) {
  return vi.fn((options: Record<string, unknown>) => {
    (options.fail as (value: Error) => void)(error);
  });
}

interface FakeCanvasOptions {
  noContext?: boolean;
  noRaf?: boolean;
  imageError?: boolean;
}

function createFakeCanvas(options: FakeCanvasOptions = {}) {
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
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => (options.noContext ? null : context)),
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
          queueMicrotask(() => {
            if (options.imageError) image.onerror?.(new Error('image load failed'));
            else image.onload?.();
          });
        },
        get() {
          return image._src ?? '';
        }
      });
      return image;
    })
  } as unknown as MiniCanvas & { getContext: ReturnType<typeof vi.fn>; createImage: ReturnType<typeof vi.fn> };
  if (!options.noRaf) {
    (canvas as MiniCanvas).requestAnimationFrame = vi.fn((callback: () => void) => {
      callback();
      return 1;
    });
  }
  return { canvas, context };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('shared canvas helpers', () => {
  it('covers all orientation branches', () => {
    const { context, canvas } = createFakeCanvas();
    const image = { src: 'tmp/a.jpg', width: 800, height: 600 };
    for (const orientation of [
      'up',
      'down',
      'down-mirrored',
      'left',
      'left-mirrored',
      'right',
      'right-mirrored',
      'up-mirrored',
      undefined
    ]) {
      drawOrientedImage(context, image, orientation, 800, 600, '#fff');
    }

    expect(context.drawImage).toHaveBeenCalledTimes(9);
    expect(context.translate).toHaveBeenCalled();
    expect(context.rotate).toHaveBeenCalled();
    expect(context.scale).toHaveBeenCalled();
    expect(canvas.width).toBe(0);
  });

  it('rejects when the canvas image fails to load', async () => {
    const { canvas } = createFakeCanvas({ imageError: true });
    await expect(loadCanvasImage(canvas, 'tmp/broken.jpg')).rejects.toThrow('image load failed');
  });

  it('falls back to setTimeout when requestAnimationFrame is absent', async () => {
    const { canvas } = createFakeCanvas({ noRaf: true });
    await expect(waitForCanvasFrame(canvas)).resolves.toBeUndefined();
  });

  it('normalizes canvas MIME and resets the backing store', () => {
    expect(normalizeCanvasMime('jpg', 'image/png')).toBe('image/jpeg');
    expect(normalizeCanvasMime('unknown', 'image/png')).toBe('image/png');
    const { canvas } = createFakeCanvas();
    resetCanvas(canvas);
    expect(canvas.width).toBe(1);
    expect(canvas.height).toBe(1);
  });
});

describe('weapp extra paths', () => {
  it('returns PNG canvas output without a JPEG quality option', async () => {
    const wx = {
      getImageInfo: success({ width: 800, height: 600, type: 'png', orientation: 'right' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      canvasToTempFilePath: success({ tempFilePath: 'tmp/canvas.png' }),
      getFileSystemManager: () => ({ stat: success({ stats: { size: 321 } }), unlink: success({}) })
    };
    vi.stubGlobal('wx', wx);
    const { canvas, context } = createFakeCanvas();
    const platform = createWeappPlatform({ getCanvas: async () => canvas });

    const result = await platform.encode({
      sourcePath: 'tmp/source.png',
      sourceWidth: 800,
      sourceHeight: 600,
      width: 800,
      height: 600,
      quality: 0.8,
      mime: 'image/png',
      strategy: 'canvas',
      orientation: 'right'
    });

    expect(context.rotate).toHaveBeenCalledWith(Math.PI / 2);
    expect(wx.canvasToTempFilePath).toHaveBeenCalledWith(expect.objectContaining({ fileType: 'png', canvas }));
    expect(wx.canvasToTempFilePath.mock.calls[0]?.[0]).not.toHaveProperty('quality');
    expect(result.mime).toBe('image/png');
  });

  it('resets the canvas when export fails', async () => {
    const wx = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      canvasToTempFilePath: failure(new Error('export failed')),
      getFileSystemManager: () => ({ stat: success({ stats: { size: 1 } }), unlink: success({}) })
    };
    vi.stubGlobal('wx', wx);
    const { canvas } = createFakeCanvas();
    const platform = createWeappPlatform({ getCanvas: async () => canvas });

    await expect(
      platform.encode({
        sourcePath: 'tmp/source.jpg',
        sourceWidth: 800,
        sourceHeight: 600,
        width: 800,
        height: 600,
        quality: 0.8,
        mime: 'image/jpeg',
        strategy: 'canvas'
      })
    ).rejects.toThrow('export failed');
    expect(canvas.width).toBe(1);
    expect(canvas.height).toBe(1);
  });

  it('omits dimensions on PC/devtools where native resizing is unsupported', async () => {
    const wx = {
      getImageInfo: success({ width: 4000, height: 3000, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      getFileSystemManager: () => ({ stat: success({ stats: { size: 100 } }) }),
      getSystemInfoSync: () => ({ platform: 'devtools', SDKVersion: '3.18.2' })
    };
    vi.stubGlobal('wx', wx);
    const platform = createWeappPlatform();

    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 1920,
      height: 1440,
      quality: 0.8,
      mime: 'image/jpeg',
      strategy: 'native'
    });

    expect(wx.compressImage.mock.calls[0]?.[0]).not.toHaveProperty('compressedWidth');
    expect(result.width).toBe(4000);
    expect(result.height).toBe(3000);
  });

  it('always requests compressed dimensions even when canIUse reports false', async () => {
    const wx = {
      getImageInfo: success({ width: 4000, height: 3000, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      getFileSystemManager: () => ({ stat: success({ stats: { size: 100 } }) }),
      canIUse: vi.fn(() => false)
    };
    vi.stubGlobal('wx', wx);
    const platform = createWeappPlatform();

    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 1920,
      height: 1440,
      quality: 0.8,
      mime: 'image/jpeg',
      strategy: 'native'
    });

    expect(wx.compressImage.mock.calls[0]?.[0]).toHaveProperty('compressedWidth', 1920);
    expect(result.width).toBe(1920);
    expect(result.height).toBe(1440);
  });

  it('retries native compression without dimensions when the API rejects them', async () => {
    let calls = 0;
    const wx = {
      getImageInfo: success({ width: 4000, height: 3000, type: 'jpeg' }),
      compressImage: vi.fn((options: Record<string, unknown>) => {
        calls++;
        if (calls === 1) (options.fail as (error: Error) => void)(new Error('unsupported option'));
        else (options.success as (result: unknown) => void)({ tempFilePath: 'tmp/native.jpg' });
      }),
      getFileSystemManager: () => ({ stat: success({ stats: { size: 100 } }) })
    };
    vi.stubGlobal('wx', wx);
    const platform = createWeappPlatform();

    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 4000,
      sourceHeight: 3000,
      width: 1920,
      height: 1440,
      quality: 0.8,
      mime: 'image/jpeg',
      strategy: 'native'
    });

    expect(wx.compressImage).toHaveBeenCalledTimes(2);
    expect(wx.compressImage.mock.calls[1]?.[0]).not.toHaveProperty('compressedWidth');
    expect(result.width).toBe(4000);
    expect(result.height).toBe(3000);
  });

  it('supports saveFile, removeFile, and readFile branches', async () => {
    const fs = {
      stat: success({ stats: { size: 100 } }),
      unlink: success({}),
      saveFile: success({ savedFilePath: 'usr/saved.jpg' }),
      readFile: success({ data: new Uint8Array([9]) })
    };
    const wx = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      getFileSystemManager: () => fs
    };
    vi.stubGlobal('wx', wx);
    const platform = createWeappPlatform();

    expect(await platform.saveFile?.('tmp/out.jpg')).toBe('usr/saved.jpg');
    expect(Array.from((await platform.readFile?.('tmp/out.jpg')) ?? [])).toEqual([9]);
    await platform.removeFile?.('tmp/out.jpg');
    expect(fs.unlink).toHaveBeenCalled();
  });

  it('throws when neither stat nor getFileInfo can report a size', async () => {
    const wx = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      getFileInfo: failure(),
      getFileSystemManager: () => ({})
    };
    vi.stubGlobal('wx', wx);
    const platform = createWeappPlatform();

    await expect(platform.getFileSize('tmp/out.jpg')).rejects.toThrow(/Unable to read file size/);
  });

  it('rejects missing APIs and canvas context', async () => {
    vi.stubGlobal('wx', {});
    expect(() => createWeappPlatform()).toThrow(/getImageInfo/);

    vi.unstubAllGlobals();
    const wx = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/native.jpg' }),
      canvasToTempFilePath: success({ tempFilePath: 'tmp/canvas.jpg' }),
      getFileSystemManager: () => ({ stat: success({ stats: { size: 1 } }) })
    };
    vi.stubGlobal('wx', wx);
    const { canvas } = createFakeCanvas({ noContext: true });
    const platform = createWeappPlatform({ getCanvas: async () => canvas });

    await expect(
      platform.encode({
        sourcePath: 'tmp/source.jpg',
        sourceWidth: 800,
        sourceHeight: 600,
        width: 800,
        height: 600,
        quality: 0.8,
        mime: 'image/jpeg',
        strategy: 'canvas'
      })
    ).rejects.toThrow(/canvas 2D context/);

    await expect(
      platform.encode({
        sourcePath: 'tmp/source.jpg',
        sourceWidth: 800,
        sourceHeight: 600,
        width: 800,
        height: 600,
        quality: 0.8,
        mime: 'image/jpeg',
        strategy: 'canvas'
      })
    ).rejects.toThrow(/canvas 2D context/);
  });
});

describe('alipay extra paths', () => {
  it('uses createOffscreenCanvas and PNG canvas output', async () => {
    const { canvas } = createFakeCanvas();
    const fs = {
      getFileInfo: success({ size: 222 }),
      unlink: success({}),
      readFile: success({ data: new Uint8Array([4]) }),
      saveFile: success({ savedFilePath: 'saved.jpg' })
    };
    const my = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg', orientation: 'left' }),
      compressImage: success({ apFilePaths: ['tmp/my.jpg'] }),
      createOffscreenCanvas: vi.fn(() => canvas),
      canvasToTempFilePath: success({ apFilePath: 'tmp/my.png' }),
      saveFile: success({ savedFilePath: 'saved.jpg' }),
      getFileSystemManager: () => fs
    };
    vi.stubGlobal('my', my);
    const platform = createAlipayPlatform();

    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 800,
      sourceHeight: 600,
      width: 800,
      height: 600,
      quality: 0.8,
      mime: 'image/png',
      strategy: 'canvas',
      orientation: 'left'
    });

    expect(my.createOffscreenCanvas).toHaveBeenCalled();
    expect(result.mime).toBe('image/png');
    expect(await platform.saveFile?.('tmp/my.jpg')).toBe('saved.jpg');
    expect(Array.from((await platform.readFile?.('tmp/my.jpg')) ?? [])).toEqual([4]);
    await platform.removeFile?.('tmp/my.jpg');
    expect(fs.unlink).toHaveBeenCalled();
  });

  it('throws for missing paths and missing native APIs', async () => {
    const my = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ apFilePaths: [] }),
      getFileSystemManager: () => ({ getFileInfo: success({ size: 1 }) })
    };
    vi.stubGlobal('my', my);
    const platform = createAlipayPlatform();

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
    ).rejects.toThrow(/did not return a file path/);

    vi.unstubAllGlobals();
    vi.stubGlobal('my', { getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }) });
    const noNative = createAlipayPlatform();
    await expect(
      noNative.encode({
        sourcePath: 'tmp/source.jpg',
        sourceWidth: 800,
        sourceHeight: 600,
        width: 800,
        height: 600,
        quality: 0.8,
        mime: 'image/jpeg',
        strategy: 'native'
      })
    ).rejects.toThrow(/compressImage is not available/);
  });

  it('throws when the file size is unavailable', async () => {
    const my = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ apFilePaths: ['tmp/my.jpg'] }),
      getFileSystemManager: () => ({ getFileInfo: success({}) })
    };
    vi.stubGlobal('my', my);
    const platform = createAlipayPlatform();
    await expect(platform.getFileSize('tmp/my.jpg')).rejects.toThrow(/Unable to read file size/);
  });
});

describe('douyin extra paths', () => {
  it('uses offscreen canvas and supports file helpers', async () => {
    const { canvas } = createFakeCanvas();
    const fs = {
      stat: success({ stats: { size: 500 } }),
      unlink: success({}),
      readFile: success({ data: new Uint8Array([5]) }),
      saveFile: success({ savedFilePath: 'saved.jpg' })
    };
    const tt = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/tt.jpg' }),
      createOffscreenCanvas: vi.fn(() => canvas),
      canvasToTempFilePath: success({ tempFilePath: 'tmp/tt.png' }),
      getFileSystemManager: () => fs,
      canIUse: vi.fn(() => {
        throw new Error('no canIUse');
      })
    };
    vi.stubGlobal('tt', tt);
    const platform = createDouyinPlatform();

    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 800,
      sourceHeight: 600,
      width: 800,
      height: 600,
      quality: 0.8,
      mime: 'image/png',
      strategy: 'canvas'
    });
    expect(result.mime).toBe('image/png');
    expect(await platform.saveFile?.('tmp/tt.jpg')).toBe('saved.jpg');
    expect(Array.from((await platform.readFile?.('tmp/tt.jpg')) ?? [])).toEqual([5]);
    await platform.removeFile?.('tmp/tt.jpg');
    expect(fs.unlink).toHaveBeenCalled();
  });

  it('falls back to getFileInfo and throws when neither reports a size', async () => {
    const tt = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/tt.jpg' }),
      getFileInfo: success({ size: 777 }),
      getFileSystemManager: () => ({ stat: failure() })
    };
    vi.stubGlobal('tt', tt);
    const platform = createDouyinPlatform();
    expect(await platform.getFileSize('tmp/tt.jpg')).toBe(777);

    vi.unstubAllGlobals();
    const noSize = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/tt.jpg' }),
      getFileInfo: success({}),
      getFileSystemManager: () => ({ stat: failure() })
    };
    vi.stubGlobal('tt', noSize);
    const failing = createDouyinPlatform();
    await expect(failing.getFileSize('tmp/tt.jpg')).rejects.toThrow(/Unable to read file size/);
  });

  it('rejects missing native APIs and missing getImageInfo', async () => {
    vi.stubGlobal('tt', {});
    expect(() => createDouyinPlatform()).toThrow(/getImageInfo/);

    vi.unstubAllGlobals();
    vi.stubGlobal('tt', {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      getFileSystemManager: () => ({ stat: success({ stats: { size: 1 } }) })
    });
    const platform = createDouyinPlatform();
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
    ).rejects.toThrow(/compressImage is not available/);
  });
});

describe('uniapp extra paths', () => {
  it('uses a provided canvas and reports PNG output', async () => {
    const { canvas } = createFakeCanvas();
    const uni = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/uni.jpg' }),
      canvasToTempFilePath: success({ tempFilePath: 'tmp/uni.png' }),
      getFileInfo: success({ size: 888 }),
      getSystemInfoSync: () => ({ uniPlatform: 'app' })
    };
    vi.stubGlobal('uni', uni);
    const platform = createUniappPlatform({ getCanvas: async () => canvas, canvasId: 'compress-canvas' });
    const result = await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 800,
      sourceHeight: 600,
      width: 800,
      height: 600,
      quality: 0.8,
      mime: 'image/png',
      strategy: 'canvas'
    });
    expect(result.mime).toBe('image/png');
    expect(uni.canvasToTempFilePath).toHaveBeenCalledWith(expect.objectContaining({ canvas, fileType: 'png' }));
  });

  it('omits dimensions for unsupported mini platforms and handles getSystemInfoSync errors', async () => {
    const uni = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/uni.jpg' }),
      getFileInfo: success({ size: 1 }),
      getSystemInfoSync: () => ({ uniPlatform: 'mp-alipay' })
    };
    vi.stubGlobal('uni', uni);
    const platform = createUniappPlatform();
    await platform.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 800,
      sourceHeight: 600,
      width: 800,
      height: 600,
      quality: 0.8,
      mime: 'image/jpeg',
      strategy: 'native'
    });
    expect(uni.compressImage.mock.calls[0]?.[0]).not.toHaveProperty('compressedWidth');

    vi.unstubAllGlobals();
    const throwing = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/uni.jpg' }),
      getFileInfo: success({ size: 1 }),
      getSystemInfoSync: () => {
        throw new Error('no system info');
      }
    };
    vi.stubGlobal('uni', throwing);
    const fromError = createUniappPlatform();
    await fromError.encode({
      sourcePath: 'tmp/source.jpg',
      sourceWidth: 800,
      sourceHeight: 600,
      width: 800,
      height: 600,
      quality: 0.8,
      mime: 'image/jpeg',
      strategy: 'native'
    });
    expect(throwing.compressImage.mock.calls[0]?.[0]).toHaveProperty('compressedWidth');
  });

  it('supports file helpers and graceful no-op cleanup', async () => {
    const fs = {
      unlink: success({}),
      readFile: success({ data: new Uint8Array([6]) })
    };
    const uni = {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/uni.jpg' }),
      getFileInfo: success({ size: 1 }),
      saveFile: success({ savedFilePath: 'saved.jpg' }),
      getFileSystemManager: () => fs,
      getSystemInfoSync: () => ({ uniPlatform: 'app' })
    };
    vi.stubGlobal('uni', uni);
    const platform = createUniappPlatform();
    expect(await platform.saveFile?.('tmp/uni.jpg')).toBe('saved.jpg');
    expect(Array.from((await platform.readFile?.('tmp/uni.jpg')) ?? [])).toEqual([6]);
    await platform.removeFile?.('tmp/uni.jpg');
    expect(fs.unlink).toHaveBeenCalled();

    vi.unstubAllGlobals();
    vi.stubGlobal('uni', {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      compressImage: success({ tempFilePath: 'tmp/uni.jpg' }),
      getFileInfo: success({ size: 1 }),
      getSystemInfoSync: () => ({ uniPlatform: 'app' })
    });
    const noFs = createUniappPlatform();
    await expect(noFs.removeFile?.('tmp/uni.jpg')).resolves.toBeUndefined();
    await expect(noFs.readFile?.('tmp/uni.jpg')).rejects.toThrow(/readBytes is not supported/);
  });

  it('throws for missing file sizes and missing native compression', async () => {
    vi.stubGlobal('uni', {
      getImageInfo: success({ width: 800, height: 600, type: 'jpeg' }),
      getFileInfo: success({}),
      getSystemInfoSync: () => ({ uniPlatform: 'app' })
    });
    const platform = createUniappPlatform();
    await expect(platform.getFileSize('tmp/uni.jpg')).rejects.toThrow(/Unable to read file size/);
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
    ).rejects.toThrow(/compressImage is not available/);
  });
});
