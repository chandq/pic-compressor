import type { ImageCompressionPreset, ImageType } from '../core/types';

export interface IMiniImageInput {
  /** 小程序本地/临时文件路径，例如 wxfile://tmp/... */
  path: string;
  /** 文件大小，单位字节；缺省时由平台文件系统读取 */
  size?: number;
  width?: number;
  height?: number;
  mime?: string;
  name?: string;
}

export interface IMiniAbortSignal {
  aborted: boolean;
}

export type MiniEncodeStrategy = 'native' | 'canvas';

export type MiniStrategy = 'auto' | MiniEncodeStrategy;

export interface IMiniCompressOptions {
  preset?: ImageCompressionPreset;
  quality?: number;
  mime?: ImageType;
  maxWidth?: number;
  maxHeight?: number;
  maxSize?: number;
  minFileSizeKB?: number;
  maxPixels?: number;
  maxCanvasDimension?: number;
  preserveLongImage?: boolean;
  targetFileSizeKB?: number | null;
  minQuality?: number;
  maxIterations?: number;
  concurrency?: number;
  keepOriginalIfLarger?: boolean;
  strictMime?: boolean;
  backgroundColor?: string;
  strategy?: MiniStrategy;
  readBytes?: boolean;
  onProgress?: (progress: number) => void;
  signal?: IMiniAbortSignal;
  name?: string;
}

export interface IMiniCompressResult {
  /** 最终临时文件路径；未压缩时等于原始路径 */
  path: string;
  /** 文件大小，单位字节 */
  size: number;
  width?: number;
  height?: number;
  /** 实际输出 MIME 类型；无法探测时使用请求/推断值 */
  mime: string;
  name?: string;
  beforeKB: number;
  afterKB: number;
  compressed: boolean;
  quality?: number;
  iterations?: number;
  targetAchieved?: boolean;
  originalPath?: string;
  bytes?: Uint8Array;
}

export interface IMiniPlatformCapabilities {
  nativeCompress: boolean;
  nativeQuality: 'continuous' | 'levels' | false;
  /** 0 ~ 1 的质量档位，按从高到低排列 */
  nativeQualityLevels?: number[];
  nativeDimensions: boolean;
  canvas: boolean;
  formats: ImageType[];
  maxCanvasDimension?: number;
  maxConcurrency?: number;
}

export interface IMiniEncodeRequest {
  sourcePath: string;
  sourceWidth: number;
  sourceHeight: number;
  width: number;
  height: number;
  quality: number;
  mime: ImageType;
  strategy: MiniEncodeStrategy;
  orientation?: string;
  backgroundColor?: string;
}

export interface IMiniEncodedImage {
  path: string;
  size: number;
  width?: number;
  height?: number;
  mime: string;
}

export interface IMiniPlatform {
  readonly name: string;
  readonly capabilities: IMiniPlatformCapabilities;
  getImageInfo(path: string): Promise<{ width: number; height: number; mime: string; orientation?: string }>;
  getFileSize(path: string): Promise<number>;
  encode(request: IMiniEncodeRequest): Promise<IMiniEncodedImage>;
  removeFile?(path: string): Promise<void>;
  saveFile?(path: string): Promise<string>;
  readFile?(path: string): Promise<Uint8Array>;
}

export interface IMiniCompressor {
  compressImage(input: IMiniImageInput, options?: IMiniCompressOptions): Promise<IMiniCompressResult>;
  compressImage(inputs: IMiniImageInput[], options?: IMiniCompressOptions): Promise<IMiniCompressResult[]>;
  supportCanvas(): boolean;
}
