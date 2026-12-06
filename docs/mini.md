# 小程序与多端压缩

`pic-compressor/mini` 是面向小程序运行时的独立入口。它复用 `pic-compressor` 的预设、尺寸策略和目标体积搜索，但把解码、编码、文件读写交给平台适配器。

主入口 `pic-compressor` 仍然只面向浏览器/WebView；H5 请使用主入口，小程序使用 `pic-compressor/mini`。

## 为什么需要独立入口

小程序没有 DOM、`File`、`Blob`、`FileReader` 和 `URL.createObjectURL`，也不能直接使用 `canvas.toBlob`。图片以临时文件 `path` 的形式存在，上传 API 接收的也是 `filePath`。因此小程序入口：

- 输入 `{ path, size? }`，返回 `{ path, size, width, height, mime, ... }`；
- 优先调用平台原生压缩（`wx.compressImage`、`my.compressImage`、`tt.compressImage`、`uni.compressImage`）；
- 原生不支持的场景（例如 PNG 转 JPG、精确连续质量）回退到页面内 `type="2d"` canvas；
- 不引入任何运行时依赖。

## 快速开始

### 微信小程序

```js
const { compressImage } = require('pic-compressor/mini');

wx.chooseMedia({
  count: 1,
  mediaType: ['image'],
  success: async ({ tempFiles }) => {
    const [file] = tempFiles;
    const result = await compressImage(
      { path: file.tempFilePath, size: file.size, name: file.tempFilePath.split('/').pop() },
      { preset: 'balanced' }
    );
    wx.uploadFile({
      url: 'https://example.com/upload',
      filePath: result.path,
      name: 'file'
    });
  }
});
```

### uni-app

```js
import { compressImage } from 'pic-compressor/mini';

const result = await compressImage({ path: tempFilePath, size: tempFile.size }, { preset: 'balanced' });
// result.path 可直接交给 uni.uploadFile 或现有 Multipart 封装
```

uni-app 编译到 mp-weixin/mp-alipay/mp-toutiao 时，会自动优先使用对应平台的原生能力；App 端使用 `uni.compressImage`。H5 不进入这个入口，请在 H5 条件编译分支中使用主入口：

```js
// #ifdef H5
import { compressImage } from 'pic-compressor';
// #endif
// #ifndef H5
import { compressImage } from 'pic-compressor/mini';
// #endif
```

### 支付宝/抖音小程序

```js
const { compressImage } = require('pic-compressor/mini');

const result = await compressImage({ path: tempFilePath, size: fileSize });
```

自动探测顺序为 `wx` → `my` → `tt` → `uni`。也可以显式创建平台：

```js
import { compressImage, createAlipayPlatform } from 'pic-compressor/mini';

const platform = createAlipayPlatform();
const result = await compressImage({ path: tempFilePath, size: fileSize }, {}, platform);
```

## 包解析

优先使用 `import { compressImage } from 'pic-compressor/mini'`。如果旧版微信「构建 npm」或第三方打包器无法解析 `exports` 子路径，可使用包内的兼容入口：

```js
const { compressImage } = require('pic-compressor/mini');

// 仍然无法解析时，回退到直接路径：
const mini = require('pic-compressor/dist/mini/index.cjs');
const compressImageFromDist = mini.compressImage;
```

`mini/package.json` 兼容层已经随包发布，指向 `dist/mini/index.cjs` / `index.mjs`。

## PNG、精确质量与 canvas 回退

原生接口通常只稳定支持 JPG：

- 微信 `wx.compressImage` 在 iOS 上仅支持 JPG；
- 支付宝 `my.compressImage` 只有 5 档 `compressLevel`；
- 抖音 `tt.compressImage` 主要面向 JPG。

需要 PNG 转 JPG、透明背景处理或精确连续质量时，传入页面内隐藏的 canvas 节点：

```html
<canvas
  id="compress-canvas"
  type="2d"
  style="position: absolute; left: -9999px; top: -9999px; width: 1px; height: 1px;"
></canvas>
```

```js
import { compressImage, createWeappPlatform } from 'pic-compressor/mini';

const platform = createWeappPlatform({
  getCanvas: () =>
    new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .select('#compress-canvas')
        .fields({ node: true, size: true })
        .exec((res) => {
          const node = res && res[0] && res[0].node;
          node ? resolve(node) : reject(new Error('compress canvas not found'));
        });
    })
});

const result = await compressImage(
  { path: tempFilePath, size: fileSize },
  { preset: 'balanced', strategy: 'auto' },
  platform
);
```

uni-app 的 canvas 回退需要额外传入 `canvasId`（`uni.canvasToTempFilePath` 要求）：

```js
const platform = createUniappPlatform({
  getCanvas,
  canvasId: 'compress-canvas'
});
```

说明：

- `strategy: 'auto'` 对 JPEG 优先走原生压缩；需要 PNG/格式转换时走 canvas。
- `strategy: 'native'` / `'canvas'` 可强制指定，便于排查问题。
- 支付宝/抖音的适配器在未提供 `getCanvas` 时会尝试 `my.createOffscreenCanvas` / `tt.createOffscreenCanvas`；离屏导出在部分机型上不稳定，生产环境建议真机验证，必要时改用页面内 canvas。
- batch 默认并发为 1，canvas 路径必须串行复用节点。

## API

### `compressImage(input | inputs, options?, platform?)`

```ts
interface IMiniImageInput {
  path: string;
  size?: number;
  width?: number;
  height?: number;
  mime?: string;
  name?: string;
}
```

`options` 与浏览器入口的预设/尺寸/目标体积语义一致，主要字段：

| 参数                                 | 默认值                   | 说明                                                                |
| ------------------------------------ | ------------------------ | ------------------------------------------------------------------- |
| `preset`                             | `balanced`               | `balanced` / `social` / `high-quality` / `thumbnail` / `long-image` |
| `quality`                            | 由预设决定               | 0 ~ 1                                                               |
| `mime`                               | `image/jpeg`             | 小程序通常只支持 JPEG；PNG 依赖 canvas                              |
| `maxWidth` / `maxHeight` / `maxSize` | 由预设决定               | 等比例尺寸限制                                                      |
| `maxPixels`                          | 由预设决定               | 输出像素上限                                                        |
| `maxCanvasDimension`                 | 平台能力与 8192 的较小值 | 小程序适配器通常限制为 4096                                         |
| `targetFileSizeKB`                   | 由预设决定               | `null` 可关闭目标体积搜索，优先速度                                 |
| `minQuality` / `maxIterations`       | 由预设决定               | 目标体积搜索下限/上限                                               |
| `concurrency`                        | `1`                      | 小程序默认串行，避免内存峰值                                        |
| `keepOriginalIfLarger`               | `true`                   | 同尺寸、同格式且输出更大时保留原图                                  |
| `strategy`                           | `auto`                   | `auto` / `native` / `canvas`                                        |
| `backgroundColor`                    | `#fff`                   | PNG 转 JPEG 时的 canvas 填充色                                      |
| `strictMime`                         | `false`                  | 平台不支持请求格式时是否抛错                                        |
| `readBytes`                          | `false`                  | 是否额外读取输出字节（默认只用 path）                               |
| `onProgress`                         | -                        | 0 ~ 100                                                             |
| `signal`                             | -                        | `{ aborted: boolean }`，协作式取消                                  |

返回值：

```ts
interface IMiniCompressResult {
  path: string;
  size: number;
  width?: number;
  height?: number;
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
```

- `path` 是上传/预览使用的最终临时文件路径；未压缩时等于原路径。
- `name` 是元数据，不会重命名物理临时文件。
- `bytes` 仅在 `readBytes: true` 时返回。

### 平台工厂

```ts
import {
  createCompressor,
  createWeappPlatform,
  createAlipayPlatform,
  createDouyinPlatform,
  createUniappPlatform,
  detectPlatform
} from 'pic-compressor/mini';
```

`createCompressor(platform, defaults?)` 适合需要复用配置、注入自定义平台（Taro/Remax/其他小程序框架）的场景：

```ts
const compressor = createCompressor(createWeappPlatform(), {
  preset: 'balanced',
  targetFileSizeKB: null
});

const result = await compressor.compressImage({ path, size });
```

## 能力矩阵

| 平台    | 原生压缩                | 输出格式             | 质量                 | 尺寸控制                                                                                  | canvas                |
| ------- | ----------------------- | -------------------- | -------------------- | ----------------------------------------------------------------------------------------- | --------------------- |
| 微信    | `wx.compressImage`      | JPG（canvas 可 PNG） | 0–100                | 2.26+ 移动端支持 `compressedWidth/Height`；PC/开发者工具不支持，有目标体积时自动走 canvas | 页面内 2D 节点        |
| 支付宝  | `my.compressImage`      | JPG（canvas 可 PNG） | 5 档 `compressLevel` | 2.8.5+ 支持尺寸                                                                           | 离屏/页面节点，需验证 |
| 抖音    | `tt.compressImage`      | 主要 JPG             | 0–100                | 按 `tt.canIUse` 探测                                                                      | 离屏/页面节点，需验证 |
| uni-app | `uni.compressImage`     | JPG（canvas 可 PNG） | 0–100                | WeChat/App 支持尺寸                                                                       | 部分平台支持          |
| H5      | 主入口 `pic-compressor` | JPEG/PNG/WebP/AVIF   | 连续                 | 支持                                                                                      | 浏览器 Canvas         |

## 行为与限制

- **目标体积**：`balanced` 默认目标 500KB。目标搜索可能多次编码；对延迟敏感的场景可传 `targetFileSizeKB: null`，或调低 `maxIterations`。
- **小文件**：小于 `minFileSizeKB` 且不触发目标体积时直接返回原 path。
- **保留原图**：同尺寸、同 MIME 且输出不小于原文件时，默认返回原 path。
- **临时文件**：每次失败/淘汰的编码输出会尽力删除；成功结果由调用方持有，压缩器不会自动删除。临时文件通常在本次启动内有效，请及时上传；需要持久化时可自行调用所创建 platform 的 `saveFile`。
- **取消**：小程序 API 无法真正中断原生调用；`signal.aborted` 会在 await 边界生效，返回后删除临时输出并抛出 `name === 'AbortError'` 的错误。
- **方向**：canvas 路径按 `orientation` 做常见 EXIF 校正；原生路径依赖平台行为，请用带方向的照片真机验证。
- **格式**：小程序端不支持 WebP/AVIF；请求不支持的 MIME 时，`strictMime: false` 会回退到平台支持的格式，`strictMime: true` 抛错。
- **非 JPEG 且无 canvas**：直接抛错。业务侧应捕获并回退原图，避免阻塞上传。
- **H5**：`pic-compressor/mini` 不打包浏览器实现；H5 使用主入口。
- **隐私**：所有处理在本地完成，不发起网络请求，不记录图片数据。

## 迁移参考

### 从 sculp-js `compressImg` 迁移（Web）

```js
// before
const result = await compressImg(file, { quality, maxSize });

// after
import { compressImage } from 'pic-compressor';
const { file: output } = await compressImage(file, {
  preset: 'balanced',
  outputMode: 'compact',
  ...(quality ? { quality: Number(quality) } : {}),
  ...(maxSize ? { maxSize: Math.max(1200, Number(maxSize)) } : {})
});
```

### 从小程序 `wxCompressImg` 迁移

保持原调用点返回字符串：

```js
import { compressImage } from 'pic-compressor/mini';

export async function wxCompressImg(file, options = {}) {
  const { path, size, name } = file || {};
  const { quality, maxSize } = options || {};
  try {
    const result = await compressImage(
      { path, size: size && size > 0 ? size : undefined, name },
      {
        preset: 'balanced',
        ...(quality ? { quality: Number(quality) } : {}),
        ...(maxSize ? { maxSize: Math.max(1200, Number(maxSize)) } : {})
      }
    );
    return result.path;
  } catch (error) {
    // 压缩失败不阻塞上传
    return path;
  }
}
```

## 性能建议

- JPEG 照片：优先原生路径，不需要页面 canvas。
- PNG 截图/需要格式转换：提供 canvas 节点，使用 `strategy: 'auto'`。
- 追求速度：`targetFileSizeKB: null`，通常只需一次编码；`balanced` 默认目标体积会进行多次搜索，但输出更小。
- 批量：保持 `concurrency: 1`；低端机不要并发多张大图。
- 大图/长图：使用预设的 `maxPixels`/`maxCanvasDimension` 限制；必要时调低 `maxPixels`。

## TypeScript

小程序入口的声明不依赖 DOM 类型，可在 `lib: ["ES2020"]`、`types: []` 的工程中直接使用。主入口仍面向浏览器，需要 DOM 类型。
