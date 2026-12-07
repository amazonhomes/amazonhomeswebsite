import {
  isPrivateStoragePath,
  publicImageVariantUrl,
  type ImageVariant,
} from '@/lib/property-images'
import { requestSignedUrl } from '@/lib/signed-url-batcher'

// The route signs for 10 minutes; stop reusing a URL a minute before it expires.
const SIGNED_URL_REUSE_MS = 9 * 60 * 1000
const MAX_CONCURRENT_LOADS = 3
// Decoded bitmaps are large (a 1280px photo is ~4 MB in memory), so only the
// most recent ones are pinned; older ones stay in the browser's HTTP cache.
const MAX_PINNED_DECODED = 12
// Entries are small strings; the caps only stop a long session that browses
// many listings from growing without bound. Least recently used goes first.
const MAX_SIGNED_URLS = 400
const MAX_IMAGE_ENTRIES = 400
const FAILED_RETRY_MS = 30 * 1000

export type SignedUrl = { url: string; expiresAt: number }

const signedUrls = new Map<string, SignedUrl>()
const signing = new Map<string, Promise<SignedUrl>>()
// Bumped on sign-out/account switch so in-flight work from the previous
// session can never write its results back into the cache.
let generation = 0

function touch<V>(map: Map<string, V>, key: string, value: V, max: number) {
  map.delete(key)
  map.set(key, value)
  while (map.size > max) map.delete(map.keys().next().value as string)
}

const signKey = (propertyId: string, path: string, variant: ImageVariant) =>
  `${propertyId}|${variant}|${path}`

/** Signed URL for a private path, reusing a still-valid one and sharing in-flight requests. */
export function getSignedUrl(
  propertyId: string,
  path: string,
  variant: ImageVariant,
): Promise<SignedUrl> {
  const key = signKey(propertyId, path, variant)
  const cached = signedUrls.get(key)
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached)
  if (cached) signedUrls.delete(key)
  const pending = signing.get(key)
  if (pending) return pending

  const startedIn = generation
  const request = requestSignedUrl(propertyId, path, variant)
    .then((url) => {
      if (startedIn !== generation) throw new Error('Session changed')
      const entry = { url, expiresAt: Date.now() + SIGNED_URL_REUSE_MS }
      touch(signedUrls, key, entry, MAX_SIGNED_URLS)
      return entry
    })
    .finally(() => {
      if (signing.get(key) === request) signing.delete(key)
    })
  signing.set(key, request)
  return request
}

export function invalidateSignedUrl(propertyId: string, path: string, variant: ImageVariant) {
  signedUrls.delete(signKey(propertyId, path, variant))
}

type ImageEntry = {
  status: 'loading' | 'loaded' | 'error'
  /** Last URL that decoded; kept while a refresh loads so the photo never blanks. */
  url?: string
  /** When a private entry's signed URL stops being reusable. */
  expiresAt?: number
  failedAt?: number
}

const images = new Map<string, ImageEntry>()
const pinned: HTMLImageElement[] = []
const listeners = new Set<() => void>()
let version = 0

// Keyed by storage path + rendition, not the signed URL, so a token refresh
// does not make an already-loaded photo look new.
const imageKey = (src: string, variant: ImageVariant) => `${variant}:${src}`
const srcOfKey = (key: string) => key.slice(key.indexOf(':') + 1)

function emit() {
  version += 1
  for (const listener of listeners) listener()
}

export function subscribePhotoCache(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getPhotoCacheVersion = () => version

export function getLoadedPhotoUrl(src: string, variant: ImageVariant): string | null {
  return images.get(imageKey(src, variant))?.url ?? null
}

export function hasPhotoFailed(src: string, variant: ImageVariant) {
  return images.get(imageKey(src, variant))?.status === 'error'
}

function needsLoad(entry: ImageEntry | undefined, now: number) {
  if (!entry) return true
  if (entry.status === 'loading') return false
  if (entry.status === 'error') return now - (entry.failedAt ?? 0) > FAILED_RETRY_MS
  return entry.expiresAt !== undefined && entry.expiresAt <= now
}

/** Lets other image components report photos they already displayed. */
export function markPhotoLoaded(
  src: string,
  variant: ImageVariant,
  url: string,
  expiresAt?: number,
) {
  const key = imageKey(src, variant)
  const existing = images.get(key)
  if (existing?.status === 'loaded' && existing.url === url) return
  if (isPrivateStoragePath(src) && !expiresAt) return
  touch(images, key, { status: 'loaded', url, expiresAt }, MAX_IMAGE_ENTRIES)
  emit()
}

/** Whether a stored WebP copy exists for this rendition (private paths always resolve one server-side). */
export function hasStoredCopy(src: string, variant: ImageVariant) {
  if (variant === 'full') return false
  return isPrivateStoragePath(src) || publicImageVariantUrl(src, variant) !== src
}

function decode(url: string, startedIn: number) {
  const img = new Image()
  img.decoding = 'async'
  img.src = url
  return img.decode().then(() => {
    if (startedIn !== generation) return
    pinned.push(img)
    if (pinned.length > MAX_PINNED_DECODED) pinned.shift()
  })
}

async function resolveUrl(
  propertyId: string,
  src: string,
  variant: ImageVariant,
): Promise<SignedUrl | { url: string; expiresAt?: undefined }> {
  if (!isPrivateStoragePath(src)) return { url: publicImageVariantUrl(src, variant) }
  return getSignedUrl(propertyId, src, variant)
}

async function loadPhoto(propertyId: string, src: string, variant: ImageVariant) {
  const key = imageKey(src, variant)
  const startedIn = generation
  const previous = images.get(key)
  touch(images, key, { status: 'loading', url: previous?.url }, MAX_IMAGE_ENTRIES)
  let next: ImageEntry
  try {
    let resolved = await resolveUrl(propertyId, src, variant)
    try {
      await decode(resolved.url, startedIn)
    } catch (error) {
      if (!isPrivateStoragePath(src)) throw error
      // A token that expired while the tab slept gets exactly one re-sign.
      invalidateSignedUrl(propertyId, src, variant)
      resolved = await resolveUrl(propertyId, src, variant)
      await decode(resolved.url, startedIn)
    }
    next = { status: 'loaded', url: resolved.url, expiresAt: resolved.expiresAt }
  } catch {
    next = { status: 'error', failedAt: Date.now() }
  }
  if (startedIn !== generation) return
  touch(images, key, next, MAX_IMAGE_ENTRIES)
  emit()
}

export type PhotoLoadJob = { propertyId: string; src: string; variant: ImageVariant }

let queue: PhotoLoadJob[] = []
let active = 0

function pump() {
  while (active < MAX_CONCURRENT_LOADS && queue.length > 0) {
    const job = queue.shift() as PhotoLoadJob
    if (!needsLoad(images.get(imageKey(job.src, job.variant)), Date.now())) continue
    active += 1
    void loadPhoto(job.propertyId, job.src, job.variant).finally(() => {
      active -= 1
      pump()
    })
  }
}

/**
 * Replaces the pending queue with `jobs`, in priority order. Downloads already
 * in flight keep going; queued ones that fell out of the window are dropped.
 * Expired private entries in the window are re-signed; others are left alone.
 */
export function setPhotoLoadWindow(jobs: PhotoLoadJob[]) {
  const now = Date.now()
  queue = jobs.filter((job) => needsLoad(images.get(imageKey(job.src, job.variant)), now))
  pump()
}

/**
 * Drops every protected photo URL and decoded bitmap. Call on sign-out and
 * account switch so a later session cannot reuse the previous one's access.
 * Public photos stay cached because anyone may view them.
 */
const clearHandlers = new Set<() => void>()

/** Registers extra protected state (e.g. SWR-held signed URLs) to drop on clear. */
export function onProtectedPhotoCacheClear(handler: () => void) {
  clearHandlers.add(handler)
}

export function clearProtectedPhotoCache() {
  generation += 1
  for (const handler of clearHandlers) handler()
  signedUrls.clear()
  signing.clear()
  queue = []
  pinned.length = 0
  for (const key of [...images.keys()]) {
    if (isPrivateStoragePath(srcOfKey(key))) images.delete(key)
  }
  emit()
}
