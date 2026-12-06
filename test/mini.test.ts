// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IMiniEncodeRequest, IMiniEncodedImage, IMiniPlatform, IMiniPlatformCapabilities } from '../src/mini';
import { compressImage as compressMini, createCompressor, detectPlatform } from '../src/mini';

interface FakePlatformOptions {
  width?: number;
  height?: number;
  mime?: string;
  orientation?: string;
  inputSize?: number;
  capabilities?: Partial<IMiniPlatformCapabilities>;
  encodeSize?: (request: IMiniEncodeRequest) => number;
  encodeError?: Error;
  readFile?: (path: string) => Promise<Uint8Array>;
}

function createFakePlatform(options: FakePlatformOptions = {}) {
  const sizes = new Map<string, number>();
  let counter = 0;
  const infoByPath = new Map<string, { width: number; height: number; mime: string }>();
  const encode = vi.fn(async (request: IMiniEncodeRequest): Promise<IMiniEncodedImage> => {
    if (options.encodeError) throw options.encodeError;
    const path = `tmp/out-${++counter}.jpg`;
    const size = options.encodeSize
      ? options.encodeSize(request)
      : Math.round(request.width * request.height * 0.1 * request.quality);
    sizes.set(path, size);
    infoByPath.set(path, { width: request.width, height: request.height, mime: request.mime });
    return {
      path,
      size,
      width: request.width,
      height: request.height,
      mime: request.mime
    };
  });
  const getImageInfo = vi.fn(
    async (path: string) =>
      infoByPath.get(path) ?? {
        width: options.width ?? 4000,
        height: options.height ?? 3000,
        mime: options.mime ?? 'image/jpeg',
        ...(options.orientation ? { orientation: options.orientation } : {})
      }
  );
  const getFileSize = vi.fn(async (path: string) => sizes.get(path) ?? options.inputSize ?? 2 * 1024 * 1024);
  const removeFile = vi.fn(async (path: string) => {
    sizes.delete(path);
  });
  const platform: IMiniPlatform = {
    name: 'fake',
    capabilities: {
      nativeCompress: true,
      nativeQuality: 'continuous',
      nativeDimensions: true,
      canvas: false,
      formats: ['image/jpeg'],
      maxConcurrency: 1,
      ...options.capabilities
    },
    getImageInfo,
    getFileSize,
    encode,
    removeFile,
    ...(options.readFile ? { readFile: options.readFile } : {})
  };
  return { platform, encode, getImageInfo, getFileSize, removeFile, sizes };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('mini compressor', () => {
  it('bypasses files smaller than minFileSizeKB without encoding', async () => {
    const fake = createFakePlatform({ inputSize: 20 * 1024 });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage({ path: 'tmp/small.jpg', size: 20 * 1024 });

    expect(result.path).toBe('tmp/small.jpg');
    expect(result.compressed).toBe(false);
    expect(result.beforeKB).toBe(20);
    expect(fake.encode).not.toHaveBeenCalled();
  });

  it('searches quality toward the balanced target and reports metadata', async () => {
    const fake = createFakePlatform({
      encodeSize: (request) => Math.round(request.width * request.height * 0.3 * request.quality)
    });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage({ path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 });

    expect(result.path).toMatch(/^tmp\/out-/);
    expect(result.width).toBe(1920);
    expect(result.height).toBe(1440);
    expect(result.targetAchieved).toBe(true);
    expect(result.size).toBeLessThanOrEqual(500 * 1024);
    expect(result.iterations).toBeGreaterThan(1);
    expect(result.afterKB).toBe(Number((result.size / 1024).toFixed(2)));
    expect(fake.encode.mock.calls.length).toBe(result.iterations);
  });

  it('swaps source dimensions for quarter-turn EXIF orientation', async () => {
    const fake = createFakePlatform({ orientation: 'right' });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage({ path: 'tmp/rotated.jpg', size: 2 * 1024 * 1024 });

    expect([result.width, result.height]).toEqual([1440, 1920]);
    expect(fake.encode.mock.calls[0]?.[0]).toMatchObject({
      sourceWidth: 3000,
      sourceHeight: 4000,
      width: 1440,
      height: 1920,
      orientation: 'right'
    });
  });

  it('shrinks dimensions when quality alone cannot reach the target', async () => {
    const fake = createFakePlatform({
      encodeSize: (request) => Math.round(request.width * request.height * 0.5)
    });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage(
      { path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 },
      { targetFileSizeKB: 100 }
    );

    expect(result.targetAchieved).toBe(true);
    expect(result.width).toBeLessThan(1920);
    expect(result.size).toBeLessThanOrEqual(100 * 1024);
  });

  it('keeps the original when the re-encoded result is not smaller', async () => {
    const inputSize = 2 * 1024 * 1024;
    const fake = createFakePlatform({
      width: 400,
      height: 300,
      inputSize,
      encodeSize: () => inputSize + 1024
    });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage({ path: 'tmp/original.jpg', size: inputSize });

    expect(result.path).toBe('tmp/original.jpg');
    expect(result.compressed).toBe(false);
    expect(result.afterKB).toBe(result.beforeKB);
    expect(fake.removeFile).toHaveBeenCalled();
  });

  it('uses discrete native quality levels when the platform exposes them', async () => {
    const fake = createFakePlatform({
      capabilities: {
        nativeQuality: 'levels',
        nativeQualityLevels: [0.9, 0.7, 0.4]
      },
      encodeSize: (request) => Math.round(request.width * request.height * 0.25 * request.quality)
    });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage({ path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 });

    expect(result.quality).toBeCloseTo(0.7, 5);
    expect(result.targetAchieved).toBe(true);
    expect(fake.encode.mock.calls.map(([request]) => request.quality)).toEqual([0.9, 0.7]);
  });

  it('falls back to JPEG when the requested MIME is unsupported', async () => {
    const fake = createFakePlatform();
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage(
      { path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 },
      { mime: 'image/webp' }
    );

    expect(result.mime).toBe('image/jpeg');
    expect(fake.encode.mock.calls[0]?.[0].mime).toBe('image/jpeg');
  });

  it('rejects an unsupported MIME in strict mode', async () => {
    const fake = createFakePlatform();
    const compressor = createCompressor(fake.platform);

    await expect(
      compressor.compressImage(
        { path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 },
        { mime: 'image/webp', strictMime: true }
      )
    ).rejects.toThrow(/does not support encoding image\/webp/);
    expect(fake.encode).not.toHaveBeenCalled();
  });

  it('rejects non-JPEG input without canvas support', async () => {
    const fake = createFakePlatform({ mime: 'image/png' });
    const compressor = createCompressor(fake.platform);

    await expect(compressor.compressImage({ path: 'tmp/screenshot.png', size: 2 * 1024 * 1024 })).rejects.toThrow(
      /Non-JPEG input or output requires Canvas/
    );
  });

  it('supports cancellation before work starts', async () => {
    const fake = createFakePlatform();
    const compressor = createCompressor(fake.platform);

    await expect(
      compressor.compressImage({ path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 }, { signal: { aborted: true } })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fake.encode).not.toHaveBeenCalled();
  });

  it('encodes once when target-size search is disabled', async () => {
    const fake = createFakePlatform({ encodeSize: () => 600 * 1024 });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage(
      { path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 },
      { targetFileSizeKB: null }
    );

    expect(fake.encode).toHaveBeenCalledTimes(1);
    expect(result.targetAchieved).toBeUndefined();
    expect(result.afterKB).toBe(600);
  });

  it('encodes once when the platform has fixed quality and cannot resize', async () => {
    const fake = createFakePlatform({
      capabilities: { nativeQuality: false, nativeDimensions: false },
      encodeSize: () => 600 * 1024
    });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage({ path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 });

    expect(fake.encode).toHaveBeenCalledTimes(1);
    expect(result.targetAchieved).toBe(false);
  });

  it('uses canvas for a target when native dimensions are unsupported', async () => {
    const fake = createFakePlatform({
      capabilities: { nativeDimensions: false, canvas: true }
    });
    const compressor = createCompressor(fake.platform);

    await compressor.compressImage({ path: 'tmp/input.jpg', size: 500 * 1024 }, { targetFileSizeKB: 200 });

    expect(fake.encode.mock.calls[0]?.[0].strategy).toBe('canvas');
  });

  it('honors an explicitly requested canvas strategy', async () => {
    const fake = createFakePlatform({
      capabilities: { canvas: true, formats: ['image/jpeg', 'image/png'] }
    });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage(
      { path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 },
      { strategy: 'canvas', targetFileSizeKB: null }
    );

    expect(fake.encode.mock.calls[0]?.[0].strategy).toBe('canvas');
    expect(result.mime).toBe('image/jpeg');
  });

  it('keeps a larger re-encoded output when keepOriginalIfLarger is false', async () => {
    const inputSize = 2 * 1024 * 1024;
    const fake = createFakePlatform({
      inputSize,
      encodeSize: () => inputSize + 1024
    });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage(
      { path: 'tmp/photo.jpg', size: inputSize },
      { keepOriginalIfLarger: false, targetFileSizeKB: null }
    );

    expect(result.compressed).toBe(true);
    expect(result.size).toBe(inputSize + 1024);
  });

  it('supports the maxSize compatibility alias and explicit dimensions', async () => {
    const fake = createFakePlatform();
    const compressor = createCompressor(fake.platform);
    const alias = await compressor.compressImage(
      { path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 },
      { maxSize: 1000, targetFileSizeKB: null }
    );
    expect([alias.width, alias.height]).toEqual([1000, 750]);

    const explicit = await compressor.compressImage(
      { path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 },
      { maxWidth: 800, maxHeight: 1000, targetFileSizeKB: null }
    );
    expect([explicit.width, explicit.height]).toEqual([800, 600]);
  });

  it('does not let a throwing progress callback break compression', async () => {
    const fake = createFakePlatform();
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage(
      { path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 },
      {
        targetFileSizeKB: null,
        onProgress: () => {
          throw new Error('progress failed');
        }
      }
    );

    expect(result.path).toMatch(/^tmp\/out-/);
  });

  it('falls back to platform file size when the encoder omits it', async () => {
    const fake = createFakePlatform();
    fake.platform.encode = vi.fn(async (request: IMiniEncodeRequest) => ({
      path: 'tmp/missing-size.jpg',
      size: 0,
      width: request.width,
      height: request.height,
      mime: request.mime
    }));
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage({ path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 });

    expect(result.size).toBe(2 * 1024 * 1024);
  });

  it('cleans up output when cancelled during encoding', async () => {
    let resolveEncode: ((value: IMiniEncodedImage) => void) | undefined;
    const fake = createFakePlatform();
    fake.platform.encode = vi.fn(
      () =>
        new Promise<IMiniEncodedImage>((resolve) => {
          resolveEncode = resolve;
        })
    );
    const compressor = createCompressor(fake.platform);
    const signal = { aborted: false };
    const promise = compressor.compressImage({ path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 }, { signal });

    await vi.waitFor(() => expect(fake.platform.encode).toHaveBeenCalled());
    signal.aborted = true;
    resolveEncode?.({ path: 'tmp/out-cancelled.jpg', size: 1024, mime: 'image/jpeg' });

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(fake.removeFile).toHaveBeenCalledWith('tmp/out-cancelled.jpg');
  });

  it('preserves batch order and limits concurrency', async () => {
    let active = 0;
    let maxActive = 0;
    const fake = createFakePlatform();
    fake.platform.encode = vi.fn(async (request: IMiniEncodeRequest) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      return {
        path: `tmp/${request.sourcePath.split('/').pop()}-out.jpg`,
        size: 10 * 1024,
        width: request.width,
        height: request.height,
        mime: 'image/jpeg'
      };
    });
    const compressor = createCompressor(fake.platform);
    const progress: number[] = [];
    const results = await compressor.compressImage(
      [
        { path: 'tmp/a.jpg', size: 100 * 1024 },
        { path: 'tmp/b.jpg', size: 100 * 1024 },
        { path: 'tmp/c.jpg', size: 100 * 1024 }
      ],
      { onProgress: (value) => progress.push(value) }
    );

    expect(results.map((item) => item.originalPath)).toEqual(['tmp/a.jpg', 'tmp/b.jpg', 'tmp/c.jpg']);
    expect(maxActive).toBe(1);
    expect(progress[progress.length - 1]).toBe(100);
  });

  it('reads bytes only when requested', async () => {
    const fake = createFakePlatform({
      readFile: async () => new Uint8Array([1, 2, 3])
    });
    const compressor = createCompressor(fake.platform);
    const result = await compressor.compressImage(
      { path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 },
      { readBytes: true }
    );

    expect(Array.from(result.bytes ?? [])).toEqual([1, 2, 3]);
  });

  it('rejects readBytes when the platform cannot read files', async () => {
    const fake = createFakePlatform();
    const compressor = createCompressor(fake.platform);

    await expect(
      compressor.compressImage({ path: 'tmp/photo.jpg', size: 2 * 1024 * 1024 }, { readBytes: true })
    ).rejects.toThrow(/readBytes is not supported/);
  });

  it('validates input and options', async () => {
    const fake = createFakePlatform();
    const compressor = createCompressor(fake.platform);

    await expect(compressor.compressImage({ path: '' })).rejects.toThrow(/non-empty path/);
    await expect(compressor.compressImage({ path: 'tmp/a.jpg', size: -1 })).rejects.toThrow(/non-negative/);
    await expect(compressor.compressImage({ path: 'tmp/a.jpg', size: 100 * 1024 }, { quality: 2 })).rejects.toThrow(
      /quality/
    );
    await expect(
      compressor.compressImage({ path: 'tmp/a.jpg', size: 100 * 1024 }, { strategy: 'bogus' as never })
    ).rejects.toThrow(/strategy/);
    await expect(
      compressor.compressImage({ path: 'tmp/a.jpg', size: 100 * 1024 }, { signal: {} as never })
    ).rejects.toThrow(/signal/);
  });

  it('rejects malformed platform adapters', () => {
    expect(() => createCompressor({} as IMiniPlatform)).toThrow(/getImageInfo/);
  });
});

describe('mini platform detection', () => {
  it('compresses through auto-detected wx APIs', async () => {
    const sizes = new Map<string, number>();
    const wx = {
      getImageInfo: vi.fn((options: Record<string, unknown>) => {
        (options.success as (result: unknown) => void)({ width: 800, height: 600, type: 'jpeg' });
      }),
      compressImage: vi.fn((options: Record<string, unknown>) => {
        const path = `tmp/auto-${sizes.size}.jpg`;
        sizes.set(path, 10 * 1024);
        (options.success as (result: unknown) => void)({ tempFilePath: path });
      }),
      getFileSystemManager: () => ({
        stat: vi.fn((options: Record<string, unknown>) => {
          (options.success as (result: unknown) => void)({ stats: { size: 10 * 1024 } });
        })
      })
    };
    vi.stubGlobal('wx', wx);

    const single = await compressMini({ path: 'tmp/a.jpg', size: 100 * 1024 });
    const batch = await compressMini([{ path: 'tmp/b.jpg', size: 100 * 1024 }]);

    expect(single.path).toMatch(/^tmp\/auto-/);
    expect(Array.isArray(batch)).toBe(true);
    expect(batch[0]?.originalPath).toBe('tmp/b.jpg');
  });

  it('throws when no platform is available', () => {
    expect(() => compressMini({ path: 'tmp/a.jpg', size: 100 * 1024 })).toThrow(/No supported mini-program image API/);
  });

  it('prefers wx over my, tt, and uni', () => {
    vi.stubGlobal('wx', { getImageInfo: vi.fn() });
    vi.stubGlobal('my', { getImageInfo: vi.fn() });
    vi.stubGlobal('tt', { getImageInfo: vi.fn() });
    vi.stubGlobal('uni', { getImageInfo: vi.fn() });

    expect(detectPlatform()?.name).toBe('weapp');
  });

  it('detects alipay, douyin, and uni-app', () => {
    vi.stubGlobal('my', { getImageInfo: vi.fn() });
    expect(detectPlatform()?.name).toBe('alipay');
    vi.unstubAllGlobals();

    vi.stubGlobal('tt', { getImageInfo: vi.fn() });
    expect(detectPlatform()?.name).toBe('douyin');
    vi.unstubAllGlobals();

    vi.stubGlobal('uni', {
      getImageInfo: vi.fn(),
      getSystemInfoSync: () => ({ uniPlatform: 'app' })
    });
    expect(detectPlatform()?.name).toBe('uniapp');
  });

  it('does not mistake a WeChat JS-SDK object for a mini-program runtime', () => {
    vi.stubGlobal('wx', { getImageInfo: vi.fn() });
    vi.stubGlobal('document', {});

    expect(() => detectPlatform()).toThrow(/use the browser entry/);
  });

  it('tells H5 callers to use the browser entry', () => {
    vi.stubGlobal('uni', { getImageInfo: vi.fn() });
    vi.stubGlobal('document', {});

    expect(() => detectPlatform()).toThrow(/use the browser entry/);
  });

  it('returns undefined in an unsupported runtime', () => {
    expect(detectPlatform()).toBeUndefined();
  });
});
