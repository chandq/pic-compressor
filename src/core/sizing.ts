import { DEFAULT_MAX_EDGE, LONG_IMAGE_RATIO } from './presets';

export interface TargetSize {
  width: number;
  height: number;
}

/** Preserve aspect ratio while enforcing dimension, pixel, and long-image limits. */
export function calculateTargetSize(
  maxWidth: number | undefined,
  maxHeight: number | undefined,
  maxPixels: number,
  maxCanvasDimension: number,
  preserveLongImage: boolean,
  originWidth: number,
  originHeight: number
): TargetSize {
  let targetMaxWidth = maxWidth;
  let targetMaxHeight = maxHeight;

  if (targetMaxWidth === undefined && targetMaxHeight === undefined) {
    targetMaxWidth = DEFAULT_MAX_EDGE;
    targetMaxHeight = DEFAULT_MAX_EDGE;
  }

  const aspectRatio = Math.max(originWidth / originHeight, originHeight / originWidth);
  if (preserveLongImage && aspectRatio >= LONG_IMAGE_RATIO) {
    if (originWidth >= originHeight) targetMaxWidth = maxCanvasDimension;
    else targetMaxHeight = maxCanvasDimension;
  }

  targetMaxWidth = Math.min(targetMaxWidth ?? maxCanvasDimension, maxCanvasDimension);
  targetMaxHeight = Math.min(targetMaxHeight ?? maxCanvasDimension, maxCanvasDimension);
  const dimensionScale = Math.min(1, targetMaxWidth / originWidth, targetMaxHeight / originHeight);
  const pixelScale = Math.min(1, Math.sqrt(maxPixels / (originWidth * originHeight)));
  const scale = Math.min(dimensionScale, pixelScale);

  return {
    width: Math.max(1, Math.floor(originWidth * scale)),
    height: Math.max(1, Math.floor(originHeight * scale))
  };
}
