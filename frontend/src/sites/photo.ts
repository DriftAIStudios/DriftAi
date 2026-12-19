// Gets a picture ready to upload, in the browser: it is opened, turned the right way up, made smaller and saved again
// as a JPEG. Saving it again leaves the camera's data (place, time, device) behind. The server checks and rewrites it once more.
// Written in type-strippable TypeScript so Node can run its tests without a build step.

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const PHOTO_ACCEPT = PHOTO_TYPES.join(',')
/** The largest original this will try to open. Larger files are refused before any work is done. */
export const PHOTO_SOURCE_LIMIT = 30 * 1024 * 1024

export interface PhotoTarget { maxSide: number, maxBytes: number, minSide: number }
export const PHOTO_TARGET: PhotoTarget = { maxSide: 1600, maxBytes: 320 * 1024, minSide: 32 }

export interface OpenPicture {
  width: number
  height: number
  /** The picture drawn at this size on white and saved as a JPEG of this quality (0 to 1). */
  jpeg(width: number, height: number, quality: number): Promise<Uint8Array>
  close(): void
}
export type OpenFile = (file: Blob) => Promise<OpenPicture>

export interface PreparedPhoto { bytes: Uint8Array, width: number, height: number }

/** A problem the person can do something about. The message is written to be shown as it is. */
export class PhotoProblem extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PhotoProblem'
  }
}

/** The largest size with the same shape whose longer side is at most `maxSide`. Never enlarges. */
export function fitWithin(width: number, height: number, maxSide: number): { width: number, height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

const SIDES = [1600, 1280, 1024, 800]
const QUALITIES = [0.86, 0.78, 0.68, 0.58]

export async function prepareJpeg(file: Blob, target: PhotoTarget = PHOTO_TARGET, open: OpenFile = openInBrowser): Promise<PreparedPhoto> {
  if (file.type && !PHOTO_TYPES.includes(file.type)) throw new PhotoProblem('Choose a JPEG, PNG or WebP picture.')
  if (file.size > PHOTO_SOURCE_LIMIT) throw new PhotoProblem('That file is over 30 MB. Choose a smaller picture.')
  let picture: OpenPicture
  try {
    picture = await open(file)
  } catch {
    throw new PhotoProblem('This browser could not open that picture. Try a JPEG or PNG.')
  }
  try {
    if (Math.min(picture.width, picture.height) < target.minSide) throw new PhotoProblem('That picture is too small to use on a page.')
    // Smaller and then plainer, until it fits. Most photos fit on the first try.
    for (const side of SIDES.filter(s => s <= target.maxSide).concat(target.maxSide < SIDES[SIDES.length - 1] ? [target.maxSide] : [])) {
      const size = fitWithin(picture.width, picture.height, side)
      if (Math.min(size.width, size.height) < target.minSide) break
      for (const quality of QUALITIES) {
        const bytes = await picture.jpeg(size.width, size.height, quality)
        if (bytes.length <= target.maxBytes) return { bytes, width: size.width, height: size.height }
      }
    }
    throw new PhotoProblem('That picture could not be made small enough. Try a different one.')
  } finally {
    picture.close()
  }
}

async function openInBrowser(file: Blob): Promise<OpenPicture> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  return {
    width: bitmap.width,
    height: bitmap.height,
    async jpeg(width, height, quality) {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const pen = canvas.getContext('2d')
      if (!pen) throw new PhotoProblem('This browser could not prepare that picture.')
      pen.fillStyle = '#fff' // a see-through PNG gets a white background, since JPEG has no transparency
      pen.fillRect(0, 0, width, height)
      pen.imageSmoothingQuality = 'high'
      pen.drawImage(bitmap, 0, 0, width, height)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      canvas.width = canvas.height = 0
      if (!blob) throw new PhotoProblem('This browser could not prepare that picture.')
      return new Uint8Array(await blob.arrayBuffer())
    },
    close: () => bitmap.close(),
  }
}
