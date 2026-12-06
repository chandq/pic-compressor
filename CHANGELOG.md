# Changelog

All notable changes to this project will be documented in this file. See [standard-version](https://github.com/conventional-changelog/standard-version) for commit guidelines.

## Unreleased

### Fixed

- WeChat PC/devtools ignore `wx.compressImage` dimensions; when a target size is set, the mini pipeline now uses the canvas strategy so quality and dimension iteration can still reach the target. Hidden canvas lookup now works from uni-app components and passes the component context to `wx.canvasToTempFilePath`.

### Added

- `pic-compressor/mini` entry for WeChat, Alipay, Douyin, and uni-app mini-programs, with native-first compression and optional canvas fallback.
- Shared preset, sizing, quality-search, and batch helpers used by both browser and mini-program pipelines.
- DOM-free TypeScript declarations for the mini-program entry and a `typecheck:mini` verification step.

### [0.1.3](https://github.com/chandq/pic-compressor/compare/v0.1.2...v0.1.3) (2026-09-20)

### [0.1.2](https://github.com/chandq/pic-compressor/compare/v0.1.1...v0.1.2) (2026-09-20)

### 0.1.1 (2026-09-20)

## [0.1.0] - 2026-09-20

- Extract browser image compression utilities from sculp-js.
- Add ESM, CommonJS, UMD, and TypeScript declaration builds.
- Add presets, long-image handling, target-size iteration, cancellation, and batch concurrency.
