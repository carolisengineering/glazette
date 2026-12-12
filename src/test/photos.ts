import type { ProcessedImage } from '../photos/process'

/** A fake processed photo. No tag gives the capture tests' photo; a tag derives blob, thumb and hash. */
export function processedPhoto(
  tag?: string,
  extra: Partial<ProcessedImage> = {},
): ProcessedImage {
  return {
    blob: new Blob([tag ?? 'full'], { type: 'image/jpeg' }),
    thumb: new Blob([tag === undefined ? 'thumb' : `t${tag}`], {
      type: 'image/jpeg',
    }),
    width: 800,
    height: 600,
    hash: tag === undefined ? 'hash-1' : `hash-${tag}`,
    takenAt: '2026-10-30T09:00:00.000Z',
    ...extra,
  }
}

export const photoFile = (name = 'pot.jpg'): File =>
  new File(['x'], name, { type: 'image/jpeg' })
