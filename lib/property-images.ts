import type { SupabaseClient } from '@supabase/supabase-js'
import type { PropertyPhoto } from '@/lib/types'

export const PRIVATE_BUCKET = 'property-images-private'
export const PREVIEW_BUCKET = 'property-previews'
export const PHOTO_UPLOAD_CONCURRENCY = 3

async function mapWithConcurrency<T, R>(
  items: T[],
  worker: (item: T, index: number) => Promise<R>,
  concurrency = PHOTO_UPLOAD_CONCURRENCY,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length)
  let nextIndex = 0
  async function runWorker() {
    while (true) {
      const index = nextIndex++
      if (index >= items.length) return
      try {
        results[index] = { status: 'fulfilled', value: await worker(items[index], index) }
      } catch (reason) {
        results[index] = { status: 'rejected', reason }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, runWorker))
  return results
}

/** `thumb` and `display` are WebP copies generated once at upload and stored
 *  next to the original; `full` is the untouched original (fullscreen viewer).
 *  No Supabase Image Transformations are requested for any variant. */
export type ImageVariant = 'thumb' | 'display' | 'full'
export type OptimizedVariant = Exclude<ImageVariant, 'full'>

export const OPTIMIZED_WIDTHS: Record<OptimizedVariant, number> = { thumb: 320, display: 1280 }
export const OPTIMIZED_VARIANTS = Object.keys(OPTIMIZED_WIDTHS) as OptimizedVariant[]

export function isOptimizedVariant(value: unknown): value is OptimizedVariant {
  return value === 'thumb' || value === 'display'
}

// Originals live at `properties/<propertyId>/<file>.<ext>` in either bucket.
const ORIGINAL_PATH_RE = /^(properties\/[^/]+)\/([^/]+)\.[a-z0-9]+$/i

/** Stored copy of an original, in the SAME bucket so locked photos keep their
 *  copies private: `properties/<id>/<name>.jpg` →
 *  `properties/<id>/optimized/<name>-320.webp`. Null for paths that have no
 *  copies (blurred previews, legacy files, anything outside `properties/`). */
export function optimizedPath(originalPath: string, variant: OptimizedVariant): string | null {
  const match = ORIGINAL_PATH_RE.exec(originalPath)
  if (!match || match[2].endsWith('-preview')) return null
  return `${match[1]}/optimized/${match[2]}-${OPTIMIZED_WIDTHS[variant]}.webp`
}

function optimizedRefs(ref: StorageRef): StorageRef[] {
  return OPTIMIZED_VARIANTS.flatMap((variant) => {
    const path = optimizedPath(ref.path, variant)
    return path ? [{ bucket: ref.bucket, path }] : []
  })
}

const PUBLIC_OBJECT_SEGMENT = '/storage/v1/object/public/'

/** Stored optimized copy of a public Supabase Storage URL (a plain object URL,
 *  never a `render/image` transformation). Anything else (legacy `/public`
 *  files, data/blob URLs, external hosts) is returned unchanged. */
export function publicImageVariantUrl(url: string, variant: ImageVariant): string {
  if (variant === 'full') return url
  const index = url.indexOf(PUBLIC_OBJECT_SEGMENT)
  if (index === -1) return url
  const [bucket, ...rest] = url.slice(index + PUBLIC_OBJECT_SEGMENT.length).split('?')[0].split('/')
  const copy = optimizedPath(decodeURIComponent(rest.join('/')), variant)
  if (!copy) return url
  return `${url.slice(0, index)}${PUBLIC_OBJECT_SEGMENT}${bucket}/${copy}`
}

/** Ask the server to generate and store the thumb/display copies for an
 *  original that was just uploaded. Best-effort: on failure the gallery keeps
 *  falling back to the original, so a save never fails because of it. */
async function generateOptimizedCopies(propertyId: string, ref: StorageRef): Promise<void> {
  if (!optimizedPath(ref.path, 'thumb')) return
  try {
    const res = await fetch('/api/property-images/optimize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId, bucket: ref.bucket, path: ref.path }),
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      console.warn(`Optimized copies not generated for ${ref.path}: ${body?.error ?? res.status}`)
    }
  } catch (error) {
    console.warn(`Optimized copies not generated for ${ref.path}:`, error)
  }
}

/** A protected original is stored as a bare Storage object PATH (no scheme,
 *  no leading slash), e.g. `properties/p-123/uuid.webp`. Anything with a
 *  scheme (`http:`, `data:`, `blob:`) or a leading `/` is a directly usable
 *  URL (public Supabase asset, data URL, or a legacy `/public` file). */
export function isPrivateStoragePath(url: string | undefined | null): url is string {
  if (!url) return false
  return !/^(https?:|data:|blob:|\/)/i.test(url)
}

function mimeToExt(mime: string): string {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg'
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/gif':
      return 'gif'
    case 'image/avif':
      return 'avif'
    default:
      return 'img'
  }
}

/** Build a physically separate, safe preview from a source image:
 *  downscaled to ~300px wide, heavily blurred into the pixels themselves,
 *  and compressed to a low-quality WebP. The blur is baked into the derived
 *  bytes — downloading the preview never reveals the original detail. */
async function generatePreviewBlob(source: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(source)
  const maxWidth = 300
  const scale = Math.min(1, maxWidth / bitmap.width)
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    bitmap.close()
    throw new Error('Canvas 2D context unavailable for preview generation')
  }
  // Irreversible blur baked into the low-res derived image.
  ctx.filter = 'blur(6px)'
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/webp', 0.45),
  )
  if (!blob) throw new Error('Preview generation failed')
  return blob
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl)
  return res.blob()
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

type StorageRef = { bucket: string; path: string }

interface PhotoResult {
  photo: PropertyPhoto
  /** Objects written during this save (removed again on rollback). */
  created: StorageRef[]
  /** Objects the saved record no longer references (removed on commit). */
  obsolete: StorageRef[]
}

export function normalizeCoverPhoto(photos: PropertyPhoto[]): PropertyPhoto[] {
  if (photos.length === 0) return photos
  return photos.map((photo, index) =>
    index === 0 ? { ...photo, protected: false } : photo,
  )
}

export type PhotoUploadStatus =
  | 'queued'
  | 'processing'
  | 'uploading-original'
  | 'uploading-preview'
  | 'optimizing'
  | 'complete'
  | 'failed'

export interface PreparedPhotos {
  photos: PropertyPhoto[]
  /** Call after BOTH row writes succeed: deletes superseded originals. */
  commit: () => Promise<void>
  /** Call when NO row write succeeded: deletes objects created by this save. */
  rollback: () => Promise<void>
}

const PREVIEW_PUBLIC_MARKER = `/storage/v1/object/public/${PREVIEW_BUCKET}/`

/** Object path inside the public preview bucket for one of its public URLs,
 *  or null for anything else (legacy `/public` files, external URLs). */
function previewBucketPath(url: string | null | undefined): string | null {
  if (!url) return null
  const i = url.indexOf(PREVIEW_PUBLIC_MARKER)
  if (i === -1) return null
  return decodeURIComponent(url.slice(i + PREVIEW_PUBLIC_MARKER.length).split('?')[0])
}

function extFromPath(path: string, fallbackMime: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(path)
  return m ? m[1].toLowerCase() : mimeToExt(fallbackMime)
}

async function removeRefs(supabase: SupabaseClient, refs: StorageRef[]) {
  const byBucket = new Map<string, string[]>()
  for (const r of refs) byBucket.set(r.bucket, [...(byBucket.get(r.bucket) ?? []), r.path])
  await Promise.all(
    [...byBucket].map(async ([bucket, paths]) => {
      const { error } = await supabase.storage.from(bucket).remove(paths)
      // Best-effort: a leftover object is harmless, a broken reference is not.
      if (error) console.warn(`Storage cleanup failed for ${bucket}:`, error.message)
    }),
  )
}

/** Storage location of a photo's original, or null for legacy `/public` files,
 *  external URLs and data/blob URLs (which have no stored copies). */
function originalRef(url: string): StorageRef | null {
  if (isPrivateStoragePath(url)) return { bucket: PRIVATE_BUCKET, path: url }
  const publicPath = previewBucketPath(url)
  return publicPath ? { bucket: PREVIEW_BUCKET, path: publicPath } : null
}

function dedupeRefs(refs: StorageRef[]): StorageRef[] {
  const seen = new Map(refs.map((r) => [`${r.bucket}:${r.path}`, r]))
  return [...seen.values()]
}

/** Every object a deleted photo owns: original, blurred preview, and both
 *  optimized copies. Only objects inside this property's own folder are ever
 *  returned, so shared legacy files are never touched. */
function removedPhotoRefs(propertyId: string, photo: PropertyPhoto): StorageRef[] {
  const folder = `properties/${propertyId}/`
  const refs: StorageRef[] = []
  const original = originalRef(photo.url)
  if (original) refs.push(original, ...optimizedRefs(original))
  const preview = previewBucketPath(photo.previewUrl)
  if (preview) refs.push({ bucket: PREVIEW_BUCKET, path: preview })
  return refs.filter((r) => r.path.startsWith(folder))
}

/** Generate stored copies for every original this photo's save created, and
 *  track them so rollback removes them and commit removes superseded ones. */
async function withOptimizedCopies(
  propertyId: string,
  result: PhotoResult,
  onOptimizing: () => void,
): Promise<PhotoResult> {
  const originals = result.created.filter((ref) => optimizedPath(ref.path, 'thumb'))
  if (originals.length > 0) onOptimizing()
  for (const ref of originals) await generateOptimizedCopies(propertyId, ref)
  return {
    photo: result.photo,
    created: [...result.created, ...originals.flatMap(optimizedRefs)],
    obsolete: [...result.obsolete, ...result.obsolete.flatMap(optimizedRefs)],
  }
}

/** A photo needs its storage moved when its lock flag no longer matches where
 *  the original physically lives. For photos that already existed, only a flag
 *  the admin actually changed triggers a move, so legacy photos and untouched
 *  photos are never re-uploaded on an ordinary save. */
function needsMigration(photo: PropertyPhoto, previous: Map<string, boolean>): boolean {
  const storedPrivately = isPrivateStoragePath(photo.url)
  const locationMismatch = photo.protected ? !storedPrivately : storedPrivately
  if (!locationMismatch) return false
  const prevProtected = previous.get(photo.url)
  return prevProtected === undefined || prevProtected !== photo.protected
}

/**
 * Prepare a property's photos for saving, using the caller's (admin) session —
 * no service-role key involved:
 *
 *   new (data: URL), protected → original to the PRIVATE bucket (path as
 *        `url`) + derived blurred preview to the PUBLIC preview bucket.
 *   new, public                → original to the PUBLIC preview bucket.
 *   existing, locked → unlocked → private original copied to the public
 *        bucket; the private original and old preview become obsolete.
 *   existing, unlocked → locked → public original copied to the private
 *        bucket + a new preview; the old public original becomes obsolete.
 *   anything else              → left untouched.
 *
 * Nothing is deleted here. The caller persists the rows, then calls `commit`
 * (delete superseded originals) or `rollback` (delete what this save created).
 * If any photo fails, everything created so far is removed and the error is
 * rethrown, so originals and the stored record stay intact.
 */
export async function preparePhotosForSave(
  supabase: SupabaseClient,
  propertyId: string,
  photos: PropertyPhoto[],
  previousPhotos: PropertyPhoto[] = [],
  onPhotoStatus?: (photo: PropertyPhoto, status: PhotoUploadStatus, error?: string) => void,
): Promise<PreparedPhotos> {
  photos = normalizeCoverPhoto(photos)
  const previous = new Map(previousPhotos.filter((p) => p.url).map((p) => [p.url, p.protected]))

  // Photos are independent, so process them concurrently; allSettled lets us
  // clean up successful uploads if a sibling fails.
  const settled = await mapWithConcurrency(
    photos,
    async (photo): Promise<PhotoResult> => {
      onPhotoStatus?.(photo, 'processing')
      try {
        let result: PhotoResult
        if (photo.file || photo.url.startsWith('blob:') || photo.url.startsWith('data:')) {
          result = await uploadNewPhoto(supabase, propertyId, photo, (status) => onPhotoStatus?.(photo, status))
        } else if (needsMigration(photo, previous)) {
          result = photo.protected
            ? await migrateToPrivate(supabase, propertyId, photo)
            : await migrateToPublic(supabase, propertyId, photo)
        } else {
          result = { photo, created: [], obsolete: [] }
        }
        result = await withOptimizedCopies(propertyId, result, () => onPhotoStatus?.(photo, 'optimizing'))
        onPhotoStatus?.(photo, 'complete')
        return result
      } catch (error) {
        onPhotoStatus?.(photo, 'failed', error instanceof Error ? error.message : String(error))
        throw error
      }
    },
  )

  const results: PhotoResult[] = []
  let failure: unknown = null
  for (const s of settled) {
    if (s.status === 'fulfilled') results.push(s.value)
    else failure ??= s.reason
  }
  const created = results.flatMap((r) => r.created)
  if (failure) {
    await removeRefs(supabase, created)
    throw failure instanceof Error ? failure : new Error(String(failure))
  }

  const finalPhotos = results.map((r) => r.photo)
  // Never delete an object the saved record still points at, or its copies.
  const stillReferenced = new Set(
    finalPhotos.flatMap((p) => {
      const original = originalRef(p.url)
      return [
        p.url,
        previewBucketPath(p.url),
        previewBucketPath(p.previewUrl),
        ...(original ? optimizedRefs(original).map((r) => r.path) : []),
      ]
    }),
  )
  const finalUrls = new Set(finalPhotos.map((p) => p.url))
  const removed = previousPhotos
    .filter((p) => p.url && !finalUrls.has(p.url))
    .flatMap((p) => removedPhotoRefs(propertyId, p))
  const obsolete = dedupeRefs([...results.flatMap((r) => r.obsolete), ...removed]).filter(
    (ref) => !stillReferenced.has(ref.path),
  )

  return {
    photos: finalPhotos,
    commit: () => removeRefs(supabase, obsolete),
    rollback: () => removeRefs(supabase, created),
  }
}

/** Locked → unlocked: copy the private original into the public bucket. */
async function migrateToPublic(
  supabase: SupabaseClient,
  propertyId: string,
  photo: PropertyPhoto,
): Promise<PhotoResult> {
  const { data: blob, error: dlErr } = await supabase.storage.from(PRIVATE_BUCKET).download(photo.url)
  if (dlErr || !blob) {
    throw new Error(`Could not read locked photo "${photo.alt}" to unlock it: ${dlErr?.message ?? 'not found'}`)
  }
  const publicPath = `properties/${propertyId}/${randomId()}.${extFromPath(photo.url, blob.type)}`
  const { error: upErr } = await supabase.storage
    .from(PREVIEW_BUCKET)
    .upload(publicPath, blob, { contentType: blob.type || undefined, upsert: false })
  if (upErr) throw new Error(`Could not unlock photo "${photo.alt}": ${upErr.message}`)

  const { data: pub } = supabase.storage.from(PREVIEW_BUCKET).getPublicUrl(publicPath)
  const obsolete: StorageRef[] = [{ bucket: PRIVATE_BUCKET, path: photo.url }]
  const oldPreview = previewBucketPath(photo.previewUrl)
  if (oldPreview) obsolete.push({ bucket: PREVIEW_BUCKET, path: oldPreview })

  return {
    photo: { url: pub.publicUrl, previewUrl: null, alt: photo.alt, protected: false },
    created: [{ bucket: PREVIEW_BUCKET, path: publicPath }],
    obsolete,
  }
}

/** Unlocked → locked: copy the public original into the private bucket and
 *  derive a new blurred preview, exactly like a fresh protected upload. */
async function migrateToPrivate(
  supabase: SupabaseClient,
  propertyId: string,
  photo: PropertyPhoto,
): Promise<PhotoResult> {
  let blob: Blob
  const sourcePath = previewBucketPath(photo.url)
  if (sourcePath) {
    const { data, error } = await supabase.storage.from(PREVIEW_BUCKET).download(sourcePath)
    if (error || !data) {
      throw new Error(`Could not read photo "${photo.alt}" to lock it: ${error?.message ?? 'not found'}`)
    }
    blob = data
  } else {
    // Legacy same-origin file (e.g. `/properties/x.png`) or external URL.
    const res = await fetch(photo.url)
    if (!res.ok) throw new Error(`Could not read photo "${photo.alt}" to lock it (HTTP ${res.status})`)
    blob = await res.blob()
  }

  const stored = await uploadProtectedBlob(supabase, propertyId, blob, photo.alt)
  return {
    ...stored,
    // Only objects in our public bucket can be removed; legacy files are
    // static deploy assets and stay as they are.
    obsolete: sourcePath ? [{ bucket: PREVIEW_BUCKET, path: sourcePath }] : [],
  }
}

/** Upload an original to the private bucket plus a derived blurred preview.
 *  If either upload fails, the other is removed before rethrowing. */
async function uploadProtectedBlob(
  supabase: SupabaseClient,
  propertyId: string,
  blob: Blob,
  alt: string,
  onStatus?: (status: PhotoUploadStatus) => void,
): Promise<PhotoResult> {
  const base = `properties/${propertyId}/${randomId()}`
  const originalPath = `${base}.${mimeToExt(blob.type)}`
  const previewPath = `${base}-preview.webp`
  const created: StorageRef[] = []
  onStatus?.('uploading-original')
  const original = await supabase.storage
    .from(PRIVATE_BUCKET)
    .upload(originalPath, blob, { contentType: blob.type || undefined, upsert: false })
  if (original.error) throw new Error(`Original upload failed: ${original.error.message}`)
  created.push({ bucket: PRIVATE_BUCKET, path: originalPath })

  try {
    onStatus?.('uploading-preview')
    const previewBlob = await generatePreviewBlob(blob)
    const preview = await supabase.storage
      .from(PREVIEW_BUCKET)
      .upload(previewPath, previewBlob, { contentType: 'image/webp', upsert: false })
    if (preview.error) throw new Error(`Preview upload failed: ${preview.error.message}`)
    created.push({ bucket: PREVIEW_BUCKET, path: previewPath })
  } catch (error) {
    await removeRefs(supabase, created)
    throw error instanceof Error ? error : new Error(String(error))
  }

  const { data: pub } = supabase.storage.from(PREVIEW_BUCKET).getPublicUrl(previewPath)
  return {
    photo: { url: originalPath, previewUrl: pub.publicUrl, alt, protected: true },
    created: [
      { bucket: PRIVATE_BUCKET, path: originalPath },
      { bucket: PREVIEW_BUCKET, path: previewPath },
    ],
    obsolete: [],
  }
}

async function uploadNewPhoto(
  supabase: SupabaseClient,
  propertyId: string,
  photo: PropertyPhoto,
  onStatus?: (status: PhotoUploadStatus) => void,
  ): Promise<PhotoResult> {
  const blob = photo.file ?? await dataUrlToBlob(photo.url)
  if (photo.protected) {
    return uploadProtectedBlob(supabase, propertyId, blob, photo.alt, onStatus)
  }
  const ext = mimeToExt(blob.type)
  const base = `properties/${propertyId}/${randomId()}`
  const publicPath = `${base}.${ext}`
  const { error: upErr } = await supabase.storage
    .from(PREVIEW_BUCKET)
    .upload(publicPath, blob, { contentType: blob.type, upsert: false })
  if (upErr) throw new Error(`Photo upload failed: ${upErr.message}`)

  const { data: pub } = supabase.storage.from(PREVIEW_BUCKET).getPublicUrl(publicPath)
  return {
    photo: { url: pub.publicUrl, previewUrl: null, alt: photo.alt, protected: false },
    created: [{ bucket: PREVIEW_BUCKET, path: publicPath }],
    obsolete: [],
  }
}
