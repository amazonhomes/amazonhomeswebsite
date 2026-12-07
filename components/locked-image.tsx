'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import useSWR, { mutate as mutateGlobal, useSWRConfig } from 'swr'
import { ImageOff, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  isPrivateStoragePath,
  publicImageVariantUrl,
  type ImageVariant,
} from '@/lib/property-images'
import {
  getSignedUrl,
  invalidateSignedUrl,
  markPhotoLoaded,
  onProtectedPhotoCacheClear,
  type SignedUrl,
} from '@/lib/photo-cache'

// The SWR key stays a readable URL; the shared photo cache reuses valid signed
// URLs (also used by the fullscreen viewer) and the batcher coalesces the rest.
// Rejections surface as SWR errors so its bounded retry applies.
function fetchSignedUrl(key: string): Promise<SignedUrl> {
  const params = new URL(key, 'http://local').searchParams
  const variant = (params.get('variant') ?? 'full') as ImageVariant
   return getSignedUrl(params.get('propertyId') as string, params.get('path') as string, variant)
}
function signedUrlKey(propertyId: string, path: string, variant: ImageVariant) {
  const base = `/api/property-images/signed-url?propertyId=${encodeURIComponent(
    propertyId,
  )}&path=${encodeURIComponent(path)}`
  return variant === 'full' ? base : `${base}&variant=${variant}`
}
// Shared across every instance (main photo, thumbnails, viewer, preloaders) so
// an image that finished loading anywhere never shows a spinner again.
const loadedImageKeys = new Set<string>()
const MAX_LOADED_IMAGE_KEYS = 1000

function rememberLoaded(key: string) {
  loadedImageKeys.delete(key)
  loadedImageKeys.add(key)
  if (loadedImageKeys.size > MAX_LOADED_IMAGE_KEYS) {
    loadedImageKeys.delete(loadedImageKeys.values().next().value as string)
  }
}

onProtectedPhotoCacheClear(() => {
  for (const key of [...loadedImageKeys]) {
    if (key.startsWith('private:')) loadedImageKeys.delete(key)
  }
  void mutateGlobal(
    (key) => typeof key === 'string' && key.startsWith('/api/property-images/signed-url'),
    undefined,
    { revalidate: false },
  )
})

export function LockedImage({
  src,
  alt,
  locked,
  previewUrl,
  propertyId,
  className,
  compact = false,
  deferSignedUrl = false,
  priority = false,
  fit = 'cover',
  tone = 'light',
   variant = 'display',
}: {
  src: string
  alt: string
  locked: boolean
  /** Safe low-res/blurred stand-in shown when `locked`. The full-resolution
   *  `src` is never rendered while locked, so the original stays private. */
  previewUrl?: string | null
  /** Required to resolve a protected original stored as a private Storage path
   *  into a short-lived signed URL (authenticated viewers only). */
  propertyId?: string
  className?: string
  compact?: boolean
  /** Defer private signed-URL work for offscreen thumbnail instances. */
  deferSignedUrl?: boolean
  priority?: boolean
   /** `contain` letterboxes the whole photo (fullscreen viewer); `cover` crops. */
  fit?: 'cover' | 'contain'
  /** `dark` styles the loading and fallback states for the black fullscreen viewer. */
  tone?: 'light' | 'dark'
  /** Rendition to load: small `thumb`, page-size `display`, or the `full` original. */
  variant?: ImageVariant
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { cache } = useSWRConfig()
  const [isNearViewport, setIsNearViewport] = useState(!deferSignedUrl)
  const [failedSignedUrl, setFailedSignedUrl] = useState<string | null>(null)
  const [failedPublicSrc, setFailedPublicSrc] = useState<string | null>(null)
  const [failedVariantSrc, setFailedVariantSrc] = useState<string | null>(null)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)

  useEffect(() => {
    if (!deferSignedUrl) {
      setIsNearViewport(true)
      return
    }

    const element = containerRef.current
    if (!element) return
    if (typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true)
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        setIsNearViewport(true)
        observer.disconnect()
      },
      { rootMargin: '250px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [deferSignedUrl])

  const isProtectedPrivatePath = !locked && isPrivateStoragePath(src)
   const hasStoredCopy =
    !locked && (isProtectedPrivatePath || publicImageVariantUrl(src, variant) !== src)
  // A stored copy that is missing (not yet backfilled) falls back to the original.
  const activeVariant: ImageVariant =
    variant !== 'full' && hasStoredCopy && failedVariantSrc !== src ? variant : 'full'
  const shouldLoadSignedUrl = !deferSignedUrl || isNearViewport
  const needsSignedUrl = isProtectedPrivatePath && Boolean(propertyId) && shouldLoadSignedUrl
  const {
    data: signed,
    error: signedUrlError,
    mutate,
  } = useSWR(
    needsSignedUrl ? signedUrlKey(propertyId as string, src, activeVariant) : null,
    fetchSignedUrl,
    {
      revalidateOnFocus: false,
      // Reuse a cached signed URL on remount while it is still valid.
      revalidateIfStale: false,
      dedupingInterval: 60_000,
      refreshInterval: 8 * 60 * 1000,
      errorRetryCount: 2,
    },
  )
   const signedIsFresh = Boolean(signed && signed.expiresAt > Date.now())
  const signedUrl = signedIsFresh ? signed?.url : undefined

  useEffect(() => {
    if (signed && !signedIsFresh) void mutate()
  }, [signed, signedIsFresh, mutate])

  const fallBackToOriginal = () => {
    if (activeVariant === 'full') return false
    setFailedVariantSrc(src)
    return true
  }

  // If a signed URL fails to load (e.g. it expired while the tab slept),
  const resignedPaths = useRef(new Set<string>())
  const publicSrc = locked
    ? previewUrl || '/placeholder.svg'
    : publicImageVariantUrl(src || '/placeholder.svg', activeVariant)
  const handleImageError = () => {
    if (!isProtectedPrivatePath) {
     if (fallBackToOriginal()) return
      setFailedPublicSrc(publicSrc)
      return
    }
     const resignKey = `${activeVariant}:${src}`
    if (!signedUrl || resignedPaths.current.has(resignKey)) {
      if (fallBackToOriginal()) return
      if (signedUrl) setFailedSignedUrl(signedUrl)
      return
    }
    resignedPaths.current.add(resignKey)
    setFailedSignedUrl(signedUrl)
    if (propertyId) invalidateSignedUrl(propertyId, src, activeVariant)
    void mutate()
      .then((fresh) => {
        if (fresh && fresh.url !== signedUrl) setFailedSignedUrl(null)
      })
      .catch(() => undefined)
  }

  const displaySrc = isProtectedPrivatePath
    ? signedUrl && signedUrl !== failedSignedUrl
      ? signedUrl
      : null
    : publicSrc === failedPublicSrc
      ? null
      : publicSrc
  const privateImageUnavailable =
    (isProtectedPrivatePath &&
      (!propertyId || Boolean(signedUrlError || failedSignedUrl)) &&
      !displaySrc) ||
    (!isProtectedPrivatePath && publicSrc === failedPublicSrc)
  const isResolvingPrivateImage =
    isProtectedPrivatePath && Boolean(propertyId) && !displaySrc && !signedUrlError
// Private originals are keyed by storage path, not the signed URL, so the
  // periodic token refresh swaps the image in place without a spinner.
   const loadKey = displaySrc
    ? isProtectedPrivatePath
      ? `private:${activeVariant}:${src}`
      : displaySrc
    : null
  const isLoaded = loadKey !== null && (loadedKey === loadKey || loadedImageKeys.has(loadKey))

  // While the full original downloads, show the page-size rendition if it has
  // already loaded, so fullscreen opens instantly and sharpens in place.
  let placeholderSrc: string | null = null
  if (variant === 'full' && !locked && !privateImageUnavailable) {
    if (isProtectedPrivatePath) {
      if (propertyId && loadedImageKeys.has(`private:display:${src}`)) {
        const cached = cache.get(signedUrlKey(propertyId, src, 'display'))?.data as
          | SignedUrl
          | undefined
        if (cached && cached.expiresAt > Date.now()) placeholderSrc = cached.url
      }
    } else {
      const displayUrl = publicImageVariantUrl(src, 'display')
      if (displayUrl !== src && loadedImageKeys.has(displayUrl)) placeholderSrc = displayUrl
    }
  }

  const markLoaded = () => {
    if (!loadKey) return
     rememberLoaded(loadKey)
    setLoadedKey(loadKey)
    if (!locked && displaySrc) {
      markPhotoLoaded(
        src,
        activeVariant,
        displaySrc,
        isProtectedPrivatePath ? signed?.expiresAt : undefined,
      )
    }
  }

  // Images served from cache (or that finished before hydration) can complete
  // without React ever seeing onLoad, so check the element directly.
  const checkAlreadyLoaded = (img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth > 0 && !isLoaded) markLoaded()
  }

  const isLoading =
    !privateImageUnavailable &&
    ((displaySrc !== null && !isLoaded) || (isResolvingPrivateImage && shouldLoadSignedUrl))
  const dark = tone === 'dark'
  const fitClass = fit === 'contain' ? 'object-contain' : 'object-cover'
  return (
    <div
      ref={containerRef}
      aria-busy={isLoading || undefined}
      className={cn('relative overflow-hidden', dark ? 'bg-white/5' : 'bg-muted', className)}
    >
      {placeholderSrc && (
        <img
          src={placeholderSrc}
          alt=""
          aria-hidden="true"
          decoding="async"
          draggable={false}
          className={cn('absolute inset-0 size-full select-none', fitClass)}
        />
      )}
      {displaySrc ? (
        <img
        ref={checkAlreadyLoaded}
          src={displaySrc}
          onLoad={markLoaded}
          onError={handleImageError}
          alt={locked ? 'Protected property photo — sign in to view' : alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={priority ? 'high' : 'auto'}
          draggable={false}
          className={cn(
            'relative size-full select-none transition-opacity duration-200',
            fitClass,
            locked && 'scale-105 blur-xl brightness-95',
            isLoaded ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : (
        privateImageUnavailable && (
          <div
            role="img"
            aria-label="Photo unavailable"
            className={cn(
              'flex size-full items-center justify-center',
              dark ? 'text-white/60' : 'text-muted-foreground',
            )}
          >
            {compact ? (
              <ImageOff aria-hidden="true" className="size-4" />
            ) : (
              <span className="flex flex-col items-center gap-2 text-sm">
                <ImageOff aria-hidden="true" className="size-6" />
                Photo unavailable
              </span>
           )}
          </div>
        )
      )}

      {isLoading && !locked && !placeholderSrc && (
        <div
          role={compact ? undefined : 'status'}
          className={cn(
            'pointer-events-none absolute inset-0 flex items-center justify-center',
            dark ? 'bg-white/5' : 'bg-muted',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'animate-spin rounded-full border-2 border-t-transparent',
              compact ? 'size-4' : 'size-6',
              dark ? 'border-white/60' : 'border-muted-foreground/50',
            )}
          />
          {!compact && <span className="sr-only">Loading photo</span>}
        </div>
      )}
      {locked && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/10 p-4 text-center text-foreground backdrop-blur-md">
          <span className="flex size-10 items-center justify-center rounded-full bg-white/70 text-foreground shadow-sm backdrop-blur-sm dark:bg-black/50 dark:text-white">
            <Lock className={cn(compact ? 'size-4' : 'size-5')} />
          </span>
          {!compact && (
            <>
              <p className="max-w-[16rem] text-sm font-medium text-balance">
                Protected photo — register or log in to unlock the full gallery.
              </p>
              <Button size="sm" variant="secondary" asChild className="mt-1">
                <Link href="/register">Unlock Photos</Link>
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
