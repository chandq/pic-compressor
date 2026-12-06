import { mapWithConcurrency } from '../core/batch';
import { searchQuality, supportsLossyQuality } from '../core/quality';
import { calculateTargetSize } from '../core/sizing';
import type { ImageType } from '../core/types';
import { inferMimeFromPath, normalizeMime, normalizePlatformMime, replaceFileExtension } from '../core/validation';
import { normalizeMiniOptions, requiresCompression, type NormalizedMiniOptions } from './options';
import type {
  IMiniCompressOptions,
  IMiniCompressResult,
  IMiniCompressor,
  IMiniEncodedImage,
  IMiniImageInput,
  IMiniPlatform,
  MiniEncodeStrategy
} from './types';

function createAbortError(): Error {
  const error = new Error('Image compression aborted');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal: NormalizedMiniOptions['signal']): void {
  if (signal?.aborted) throw createAbortError();
}

function reportProgress(options: NormalizedMiniOptions, progress: number): void {
  if (!options.onProgress) return;
  try {
    options.onProgress(Math.max(0, Math.min(100, Math.round(progress))));
  } catch {
    // 进度回调不应影响压缩主流程。
  }
}

function roundKB(value: number): number {
  return Number((value / 1024).toFixed(2));
}

function validateInput(input: IMiniImageInput): void {
  if (!input || typeof input.path !== 'string' || input.path.length === 0) {
    throw new TypeError('Mini-program input requires a non-empty path');
  }
  if (input.size !== undefined && (!Number.isFinite(input.size) || input.size < 0)) {
    throw new TypeError('input.size must be a non-negative finite number');
  }
  if (input.width !== undefined && (!Number.isFinite(input.width) || input.width <= 0)) {
    throw new TypeError('input.width must be a positive finite number');
  }
  if (input.height !== undefined && (!Number.isFinite(input.height) || input.height <= 0)) {
    throw new TypeError('input.height must be a positive finite number');
  }
  if (input.mime !== undefined && !input.mime.startsWith('image/')) {
    throw new TypeError(`input.mime must be an image mime type: ${input.mime}`);
  }
  if (input.name !== undefined && (typeof input.name !== 'string' || input.name.length === 0)) {
    throw new TypeError('input.name must be a non-empty string');
  }
}

function resolveMime(requested: ImageType, platform: IMiniPlatform, strictMime: boolean): ImageType {
  if (platform.capabilities.formats.includes(requested)) return requested;
  if (strictMime) {
    throw new Error(`Current platform does not support encoding ${requested}`);
  }
  const fallback = platform.capabilities.formats.includes('image/jpeg')
    ? 'image/jpeg'
    : platform.capabilities.formats[0];
  if (!fallback) throw new Error('Current platform does not support any image output format');
  return fallback;
}

function chooseStrategy(
  platform: IMiniPlatform,
  sourceMime: ImageType,
  requestedMime: ImageType,
  strategy: NormalizedMiniOptions['strategy'],
  targetFileSizeKB: number | undefined
): MiniEncodeStrategy {
  const capabilities = platform.capabilities;
  if (strategy === 'canvas') {
    if (!capabilities.canvas) throw new Error('Canvas encoding is not available on this platform');
    return 'canvas';
  }
  if (strategy === 'native') {
    if (!capabilities.nativeCompress) throw new Error('Native compression is not available on this platform');
    return 'native';
  }

  if (sourceMime !== 'image/jpeg' || requestedMime !== 'image/jpeg') {
    if (capabilities.canvas) return 'canvas';
    throw new Error('Non-JPEG input or output requires Canvas support on this platform');
  }
  // PC 微信/开发者工具不支持原生尺寸参数；有目标体积时用 Canvas 才能降尺寸。
  if (capabilities.nativeCompress) {
    if (targetFileSizeKB !== undefined && !capabilities.nativeDimensions && capabilities.canvas) {
      return 'canvas';
    }
    return 'native';
  }
  if (capabilities.canvas) return 'canvas';
  throw new Error('Current platform has no available image encoder');
}

function outputName(input: IMiniImageInput, options: NormalizedMiniOptions, mime: ImageType): string | undefined {
  const source = options.name ?? input.name ?? input.path.split('/').pop();
  return source ? replaceFileExtension(source, mime) : undefined;
}

function originalResult(
  input: IMiniImageInput,
  inputSize: number,
  mime: string,
  width: number | undefined,
  height: number | undefined,
  bytes: Uint8Array | undefined
): IMiniCompressResult {
  const beforeKB = roundKB(inputSize);
  return {
    path: input.path,
    size: inputSize,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    mime,
    ...(input.name ? { name: input.name } : {}),
    beforeKB,
    afterKB: beforeKB,
    compressed: false,
    originalPath: input.path,
    ...(bytes ? { bytes } : {})
  };
}

async function readBytes(
  platform: IMiniPlatform,
  path: string,
  options: NormalizedMiniOptions
): Promise<Uint8Array | undefined> {
  if (!options.readBytes) return undefined;
  if (!platform.readFile) throw new Error('readBytes is not supported by this platform');
  return platform.readFile(path);
}

async function compressOne(
  platform: IMiniPlatform,
  input: IMiniImageInput,
  options: NormalizedMiniOptions
): Promise<IMiniCompressResult> {
  validateInput(input);
  reportProgress(options, 0);
  throwIfAborted(options.signal);

  const inputSize = input.size !== undefined && input.size > 0 ? input.size : await platform.getFileSize(input.path);
  if (!Number.isFinite(inputSize) || inputSize < 0) {
    throw new Error(`Invalid input file size: ${String(inputSize)}`);
  }
  const inputMime = normalizeMime(input.mime ?? '') ?? inferMimeFromPath(input.path) ?? 'image/jpeg';

  if (!requiresCompression(inputSize, options)) {
    const bytes = await readBytes(platform, input.path, options);
    reportProgress(options, 100);
    return originalResult(input, inputSize, inputMime, input.width, input.height, bytes);
  }

  const info = await platform.getImageInfo(input.path);
  if (!info || !Number.isFinite(info.width) || !Number.isFinite(info.height) || info.width <= 0 || info.height <= 0) {
    throw new Error(`Failed to read image dimensions: ${input.path}`);
  }
  const sourceMime = normalizeMime(input.mime ?? '') ?? normalizePlatformMime(info.mime) ?? inputMime;
  const requestedMime = resolveMime(options.mime, platform, options.strictMime);
  const strategy = chooseStrategy(platform, sourceMime, requestedMime, options.strategy, options.targetFileSizeKB);
  const quarterTurn =
    info.orientation === 'left' ||
    info.orientation === 'right' ||
    info.orientation === 'left-mirrored' ||
    info.orientation === 'right-mirrored';
  const sourceWidth = quarterTurn ? info.height : info.width;
  const sourceHeight = quarterTurn ? info.width : info.height;

  const maxCanvasDimension = Math.min(
    options.maxCanvasDimension,
    platform.capabilities.maxCanvasDimension ?? options.maxCanvasDimension
  );
  const targetSize = calculateTargetSize(
    options.maxWidth,
    options.maxHeight,
    options.maxPixels,
    maxCanvasDimension,
    options.preserveLongImage,
    sourceWidth,
    sourceHeight
  );

  const configuredTargetBytes = options.targetFileSizeKB === undefined ? undefined : options.targetFileSizeKB * 1024;
  const dimensionsInitiallyUnchanged = targetSize.width === sourceWidth && targetSize.height === sourceHeight;
  const originalSizeTargetBytes =
    options.keepOriginalIfLarger && dimensionsInitiallyUnchanged && sourceMime === requestedMime
      ? Math.max(0, inputSize - 1)
      : undefined;
  const encodingTargetBytes =
    configuredTargetBytes === undefined
      ? originalSizeTargetBytes
      : originalSizeTargetBytes === undefined
        ? configuredTargetBytes
        : Math.min(configuredTargetBytes, originalSizeTargetBytes);

  let width = targetSize.width;
  let height = targetSize.height;
  let totalIterations = 0;
  let last: IMiniEncodedImage | undefined;
  let lastQuality: number | undefined;
  const createdPaths = new Set<string>();

  const discard = (path: string): void => {
    if (!path || path === input.path) return;
    createdPaths.delete(path);
    try {
      const removal = platform.removeFile?.(path);
      if (removal && typeof removal.catch === 'function') removal.catch(() => undefined);
    } catch {
      // Temporary files are best-effort cleanup.
    }
  };

  try {
    while (totalIterations < options.maxIterations) {
      const completedIterations = totalIterations;
      let attempts = 0;
      const qualityLevels =
        strategy === 'native' && platform.capabilities.nativeQuality === 'levels'
          ? platform.capabilities.nativeQualityLevels
          : undefined;
      const supportsQuality =
        strategy === 'native' && platform.capabilities.nativeQuality === false ? () => false : supportsLossyQuality;

      const search = await searchQuality<IMiniEncodedImage>({
        initialQuality: options.quality,
        minQuality: options.minQuality,
        maxIterations: options.maxIterations - completedIterations,
        targetBytes: encodingTargetBytes,
        supportsLossyQuality: supportsQuality,
        ...(qualityLevels && qualityLevels.length > 0 ? { qualityLevels } : {}),
        encode: async (quality) => {
          throwIfAborted(options.signal);
          let encoded = await platform.encode({
            sourcePath: input.path,
            sourceWidth,
            sourceHeight,
            width,
            height,
            quality,
            mime: requestedMime,
            strategy,
            backgroundColor: options.backgroundColor,
            ...(info.orientation ? { orientation: info.orientation } : {})
          });
          if (!encoded || typeof encoded.path !== 'string' || encoded.path.length === 0) {
            throw new Error('Platform encoder returned an invalid path');
          }
          if (!Number.isFinite(encoded.size) || encoded.size <= 0) {
            encoded = { ...encoded, size: await platform.getFileSize(encoded.path) };
          }
          if (!Number.isFinite(encoded.size) || encoded.size <= 0) {
            throw new Error(`Platform encoder returned an invalid file size: ${encoded.path}`);
          }
          if (encoded.path !== input.path) createdPaths.add(encoded.path);
          attempts++;
          reportProgress(options, 10 + ((completedIterations + attempts) / options.maxIterations) * 80);
          const mime = normalizePlatformMime(encoded.mime) ?? requestedMime;
          return { payload: encoded, size: encoded.size, mime, quality };
        },
        onDiscard: (attempt) => discard(attempt.payload.path)
      });

      totalIterations += search.iterations;
      last = search.best.payload;
      lastQuality = search.best.quality;

      if (
        encodingTargetBytes === undefined ||
        last.size <= encodingTargetBytes ||
        totalIterations >= options.maxIterations
      ) {
        break;
      }

      const canResize =
        platform.capabilities.canvas || (strategy === 'native' && platform.capabilities.nativeDimensions);
      if (!canResize) break;

      const scale = Math.min(0.9, Math.sqrt(encodingTargetBytes / last.size) * 0.95);
      const nextWidth = Math.max(1, Math.floor(width * scale));
      const nextHeight = Math.max(1, Math.floor(height * scale));
      if ((nextWidth === width && nextHeight === height) || (width === 1 && height === 1)) break;

      discard(last.path);
      last = undefined;
      lastQuality = undefined;
      width = nextWidth;
      height = nextHeight;
    }

    if (!last) throw new Error('Image encoding did not produce a result');
    throwIfAborted(options.signal);

    const finalInfo = await platform.getImageInfo(last.path).catch(() => undefined);
    const lastMime = normalizePlatformMime(finalInfo?.mime ?? last.mime) ?? requestedMime;
    const finalWidth = finalInfo && finalInfo.width > 0 ? finalInfo.width : (last.width ?? width);
    const finalHeight = finalInfo && finalInfo.height > 0 ? finalInfo.height : (last.height ?? height);
    if (
      options.keepOriginalIfLarger &&
      dimensionsInitiallyUnchanged &&
      sourceMime === lastMime &&
      last.size >= inputSize
    ) {
      discard(last.path);
      const bytes = await readBytes(platform, input.path, options);
      reportProgress(options, 100);
      return originalResult(input, inputSize, sourceMime, sourceWidth, sourceHeight, bytes);
    }

    for (const path of Array.from(createdPaths)) {
      if (path !== last.path) discard(path);
    }

    const bytes = await readBytes(platform, last.path, options);

    const name = outputName(input, options, lastMime);
    const result: IMiniCompressResult = {
      path: last.path,
      size: last.size,
      width: finalWidth,
      height: finalHeight,
      mime: lastMime,
      ...(name ? { name } : {}),
      beforeKB: roundKB(inputSize),
      afterKB: roundKB(last.size),
      compressed: last.path !== input.path,
      ...(lastQuality !== undefined ? { quality: lastQuality } : {}),
      iterations: totalIterations,
      ...(options.targetFileSizeKB !== undefined
        ? { targetAchieved: last.size <= options.targetFileSizeKB * 1024 }
        : {}),
      originalPath: input.path,
      ...(bytes ? { bytes } : {})
    };
    reportProgress(options, 100);
    return result;
  } catch (error) {
    for (const path of Array.from(createdPaths)) discard(path);
    throw error;
  }
}

export function createCompressor(platform: IMiniPlatform, defaults: IMiniCompressOptions = {}): IMiniCompressor {
  if (!platform || typeof platform.getImageInfo !== 'function' || typeof platform.getFileSize !== 'function') {
    throw new TypeError('createCompressor requires a platform with getImageInfo and getFileSize');
  }
  if (typeof platform.encode !== 'function') {
    throw new TypeError('createCompressor requires a platform with encode');
  }
  if (!platform.capabilities || !Array.isArray(platform.capabilities.formats)) {
    throw new TypeError('createCompressor requires platform capabilities with a formats array');
  }

  const compressSingle = async (input: IMiniImageInput, options?: IMiniCompressOptions) =>
    compressOne(platform, input, normalizeMiniOptions({ ...defaults, ...options }));

  const compressImage = (async (
    input: IMiniImageInput | IMiniImageInput[],
    options?: IMiniCompressOptions
  ): Promise<IMiniCompressResult | IMiniCompressResult[]> => {
    if (Array.isArray(input)) {
      if (input.length === 0) return [];
      const normalized = normalizeMiniOptions({ ...defaults, ...options });
      const effectiveConcurrency = Math.max(
        1,
        Math.min(normalized.concurrency, platform.capabilities.maxConcurrency ?? 1)
      );
      const progresses = Array.from({ length: input.length }, () => 0);
      return mapWithConcurrency(input, effectiveConcurrency, (item, index) => {
        const itemOptions: NormalizedMiniOptions = normalized.onProgress
          ? {
              ...normalized,
              onProgress: (progress) => {
                progresses[index] = progress;
                reportProgress(normalized, progresses.reduce((sum, current) => sum + current, 0) / input.length);
              }
            }
          : normalized;
        return compressOne(platform, item, itemOptions);
      });
    }
    return compressSingle(input, options);
  }) as {
    (input: IMiniImageInput, options?: IMiniCompressOptions): Promise<IMiniCompressResult>;
    (inputs: IMiniImageInput[], options?: IMiniCompressOptions): Promise<IMiniCompressResult[]>;
  };

  return {
    compressImage,
    supportCanvas: () => platform.capabilities.canvas
  };
}

export type { IMiniCompressor } from './types';
