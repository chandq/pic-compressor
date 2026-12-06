export interface QualityAttempt<T> {
  payload: T;
  size: number;
  mime: string;
  quality: number;
}

export interface SearchQualityOptions<T> {
  initialQuality: number;
  minQuality: number;
  maxIterations: number;
  targetBytes: number | undefined;
  supportsLossyQuality: (mime: string) => boolean;
  encode: (quality: number) => Promise<QualityAttempt<T>>;
  onDiscard?: (attempt: QualityAttempt<T>) => void;
  /** Discrete platform quality levels (0..1), highest first. */
  qualityLevels?: number[];
}

export function supportsLossyQuality(mime: string): boolean {
  return mime === 'image/jpeg' || mime === 'image/webp' || mime === 'image/avif';
}

/**
 * Search for the highest quality that satisfies the target size. The iteration
 * order intentionally matches the original browser implementation so result
 * metadata such as `iterations` stays stable.
 */
export async function searchQuality<T>(
  options: SearchQualityOptions<T>
): Promise<{ best: QualityAttempt<T>; iterations: number }> {
  let iterations = 0;
  const encode = async (quality: number): Promise<QualityAttempt<T>> => {
    const attempt = await options.encode(quality);
    iterations++;
    return attempt;
  };

  const levels = options.qualityLevels;
  if (levels && levels.length > 0) {
    const sorted = Array.from(new Set(levels)).sort((left, right) => right - left);
    const unique = sorted.filter((quality) => quality >= options.minQuality);
    if (unique.length === 0) unique.push(sorted[0]!);
    if (options.targetBytes === undefined) {
      const best = await encode(unique[0]!);
      return { best, iterations };
    }

    let previous: QualityAttempt<T> | undefined;
    let best: QualityAttempt<T> | undefined;
    const limit = Math.min(unique.length, options.maxIterations);
    for (let index = 0; index < limit; index++) {
      const attempt = await encode(unique[index]!);
      if (!options.supportsLossyQuality(attempt.mime)) {
        if (previous) options.onDiscard?.(previous);
        return { best: attempt, iterations };
      }
      if (attempt.size <= options.targetBytes) {
        if (previous) options.onDiscard?.(previous);
        best = attempt;
        break;
      }
      if (previous) options.onDiscard?.(previous);
      previous = attempt;
      best = attempt;
    }
    if (!best) throw new Error('Image encoding did not produce a result');
    return { best, iterations };
  }

  const initial = await encode(options.initialQuality);
  if (
    options.targetBytes === undefined ||
    initial.size <= options.targetBytes ||
    !options.supportsLossyQuality(initial.mime) ||
    options.maxIterations <= 1 ||
    options.initialQuality <= options.minQuality
  ) {
    return { best: initial, iterations };
  }

  const minimum = await encode(options.minQuality);
  if (minimum.size > options.targetBytes) {
    options.onDiscard?.(initial);
    return { best: minimum, iterations };
  }

  let best = minimum;
  options.onDiscard?.(initial);
  let lowerQuality = options.minQuality;
  let upperQuality = options.initialQuality;
  const searchIterations = options.maxIterations - iterations;
  for (let index = 0; index < searchIterations && upperQuality - lowerQuality > 0.01; index++) {
    const nextQuality = (lowerQuality + upperQuality) / 2;
    const nextResult = await encode(nextQuality);
    if (nextResult.size <= options.targetBytes) {
      options.onDiscard?.(best);
      best = nextResult;
      lowerQuality = nextQuality;
    } else {
      options.onDiscard?.(nextResult);
      upperQuality = nextQuality;
    }
  }
  return { best, iterations };
}
